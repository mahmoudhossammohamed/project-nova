import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
  APP_SETTING_KEYS,
  ErrorCode,
  JOBS,
  QUEUES,
  type ProcessVideoJobData,
} from '@nova/shared-contracts';
import { ApiException } from '../../common/errors';
import type { Locale } from '../../common/http/locale';
import { VisibilityService } from '../../common/privacy';
import { QueuesService } from '../../common/queues';
import { RedisService } from '../../common/redis';
import { AppSettingsService } from '../../common/settings';
import { PrismaService } from '../../database';
import { MediaPurpose, Prisma, ProcessingStatus, Visibility } from '../../generated/prisma/client';
import type { UploadTargetDto } from '../media/dto/upload.dto';
import { MediaAssetsService } from '../media/media-assets.service';
import { extensionForMime } from '../media/upload-policy';
import type {
  CreateVideoDto,
  CreateVideoResponseDto,
  UpdateVideoDto,
  VideoStatusDto,
} from './dto/video.dto';
import type { VideoViewDto } from './dto/video-views.dto';
import { collectHashtags } from './hashtags';
import { VideoEventsService } from './video-events.service';
import { VideoHashtagsService } from './video-hashtags.service';
import { publishVideoTx, unpublishVideoTx } from './video-publishing';
import { VideoPresenter, videoViewInclude } from './video.presenter';

export const MAX_HASHTAGS_PER_VIDEO = 20;
export const progressKey = (videoId: string): string => `video:progress:${videoId}`;
export const PROGRESS_TTL_SECONDS = 24 * 60 * 60;

/** Lifecycle of a video owned by the caller (draft → upload → processing → publish → delete). */
@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly presenter: VideoPresenter,
    private readonly visibility: VisibilityService,
    private readonly assets: MediaAssetsService,
    private readonly hashtags: VideoHashtagsService,
    private readonly queues: QueuesService,
    private readonly redis: RedisService,
    private readonly settings: AppSettingsService,
    private readonly events: VideoEventsService,
  ) {}

  // ───────────────────────────── create / upload ─────────────────────────────

  async create(
    userId: string,
    dto: CreateVideoDto,
    locale: Locale,
  ): Promise<CreateVideoResponseDto> {
    this.assertTrim(dto.trimStartMs, dto.trimEndMs);
    await this.assertCategory(dto.categoryId);

    const videoId = randomUUID();
    const sourceKey = `videos/${videoId}/source.${extensionForMime(dto.mimeType)}`;
    // validates MIME/size and registers the PENDING asset; the key derives from the video id
    const { target } = await this.assets.createUpload(
      userId,
      { purpose: MediaPurpose.VIDEO_SOURCE, mimeType: dto.mimeType, sizeBytes: dto.sizeBytes },
      { id: videoId, key: sourceKey },
    );

    try {
      await this.prisma.$transaction(async (tx) => {
        const cover = dto.coverUploadId
          ? await this.assets.claim(userId, dto.coverUploadId, MediaPurpose.VIDEO_COVER, tx)
          : null;
        await tx.video.create({
          data: {
            id: videoId,
            authorId: userId,
            categoryId: dto.categoryId ?? null,
            caption: dto.caption ?? '',
            description: dto.description ?? null,
            visibility: dto.visibility ?? Visibility.PUBLIC,
            allowComments: dto.allowComments ?? true,
            soundTitle: dto.soundTitle ?? null,
            soundArtist: dto.soundArtist ?? null,
            trimStartMs: dto.trimStartMs ?? null,
            trimEndMs: dto.trimEndMs ?? null,
            coverTimeMs: dto.coverTimeMs ?? null,
            coverKey: cover?.key ?? null,
            sourceKey,
            publishRequested: dto.publish ?? false,
          },
        });
        await this.hashtags.replace(
          tx,
          videoId,
          collectHashtags(dto.caption, dto.hashtags, MAX_HASHTAGS_PER_VIDEO),
        );
      });
    } catch (err) {
      await this.assets.release(sourceKey);
      throw err;
    }
    return { video: await this.viewOf(videoId, userId, locale), upload: target };
  }

  async refreshUploadTarget(userId: string, videoId: string): Promise<UploadTargetDto> {
    const video = await this.findOwned(userId, videoId);
    if (video.processingStatus !== ProcessingStatus.PENDING_UPLOAD) {
      throw ApiException.conflict('The video was already uploaded');
    }
    return this.assets.refreshTarget(userId, videoId);
  }

  /**
   * Verifies the uploaded object and enqueues processing. Idempotent; a `FAILED` video can be
   * retried, a `REJECTED` one cannot (the file itself is unacceptable → `409`).
   * State machine: PENDING_UPLOAD → UPLOADED (object verified) → QUEUED (job accepted by the
   * queue) → PROCESSING (first worker progress) → READY | FAILED | REJECTED.
   */
  async completeUpload(userId: string, videoId: string, locale: Locale): Promise<VideoViewDto> {
    const video = await this.findOwned(userId, videoId);
    const status = video.processingStatus;
    if (
      status === ProcessingStatus.QUEUED ||
      status === ProcessingStatus.PROCESSING ||
      status === ProcessingStatus.READY
    ) {
      return this.viewOf(videoId, userId, locale);
    }
    if (status === ProcessingStatus.REJECTED) {
      throw ApiException.conflict(
        'This file cannot be processed; upload a different video',
        ErrorCode.VIDEO_NOT_READY,
      );
    }

    const asset = await this.assets.complete(userId, videoId);
    const retry = status === ProcessingStatus.FAILED;
    const moved = await this.prisma.video.updateMany({
      where: {
        id: videoId,
        processingStatus: {
          in: [ProcessingStatus.PENDING_UPLOAD, ProcessingStatus.UPLOADED, ProcessingStatus.FAILED],
        },
      },
      data: {
        processingStatus: ProcessingStatus.UPLOADED,
        processingError: null,
        sourceKey: asset.key,
        sizeBytes: asset.sizeBytes,
        mimeType: asset.mimeType,
      },
    });
    if (moved.count === 0) return this.viewOf(videoId, userId, locale);
    await this.redis.client.del(progressKey(videoId));

    const job: ProcessVideoJobData = {
      videoId,
      sourceKey: asset.key,
      trimStartMs: video.trimStartMs,
      trimEndMs: video.trimEndMs,
      coverTimeMs: video.coverTimeMs,
      customCoverKey: video.coverKey,
      maxDurationSeconds: await this.settings.getNumber(APP_SETTING_KEYS.MAX_VIDEO_SECONDS),
    };
    try {
      await this.queues.add(QUEUES.VIDEO_PROCESSING, JOBS.PROCESS_VIDEO, job, {
        jobId: retry ? `video-${videoId}-retry-${Date.now()}` : `video-${videoId}`,
      });
    } catch (err) {
      this.logger.error(`Could not enqueue video ${videoId}: ${String(err)}`);
      throw new ApiException(
        503,
        ErrorCode.SERVICE_UNAVAILABLE,
        'Processing is temporarily unavailable, retry shortly',
      );
    }
    // conditional: the worker may already have moved it to PROCESSING
    await this.prisma.video.updateMany({
      where: { id: videoId, processingStatus: ProcessingStatus.UPLOADED },
      data: { processingStatus: ProcessingStatus.QUEUED, processingQueuedAt: new Date() },
    });
    return this.viewOf(videoId, userId, locale);
  }

  async status(userId: string, videoId: string): Promise<VideoStatusDto> {
    const video = await this.findOwned(userId, videoId);
    const stored = Number(await this.redis.client.get(progressKey(videoId))) || 0;
    const status = video.processingStatus;
    const progress =
      status === ProcessingStatus.READY
        ? 100
        : status === ProcessingStatus.PENDING_UPLOAD ||
            status === ProcessingStatus.UPLOADED ||
            status === ProcessingStatus.QUEUED
          ? 0
          : Math.min(99, Math.max(0, Math.round(stored)));
    return {
      processingStatus: status,
      progress,
      error:
        status === ProcessingStatus.FAILED || status === ProcessingStatus.REJECTED
          ? video.processingError
          : null,
    };
  }

  // ───────────────────────────── read / update ─────────────────────────────

  /** The video if the viewer may see it (published rules) or owns it; `404` otherwise. */
  async get(viewerId: string | null, videoId: string, locale: Locale): Promise<VideoViewDto> {
    const video = await this.prisma.video.findFirst({
      where: { AND: [{ id: videoId }, this.visibleOrOwn(viewerId)] },
      include: videoViewInclude,
    });
    if (!video) throw ApiException.notFound('Video not found');
    return this.presenter.toView(video, viewerId, { locale });
  }

  async update(
    userId: string,
    videoId: string,
    dto: UpdateVideoDto,
    locale: Locale,
  ): Promise<VideoViewDto> {
    const video = await this.findOwned(userId, videoId);
    if (dto.categoryId !== undefined) await this.assertCategory(dto.categoryId);

    const previousCover = video.coverKey;
    let replacedCover = false;
    await this.prisma.$transaction(async (tx) => {
      const data: Prisma.VideoUncheckedUpdateInput = {};
      if (dto.caption !== undefined) data.caption = dto.caption;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.categoryId !== undefined) data.categoryId = dto.categoryId;
      if (dto.visibility !== undefined) data.visibility = dto.visibility;
      if (dto.allowComments !== undefined) data.allowComments = dto.allowComments;
      if (dto.coverUploadId) {
        const cover = await this.assets.claim(
          userId,
          dto.coverUploadId,
          MediaPurpose.VIDEO_COVER,
          tx,
        );
        data.coverKey = cover.key;
        replacedCover = cover.key !== previousCover;
      }
      if (Object.keys(data).length > 0) await tx.video.update({ where: { id: videoId }, data });

      if (dto.caption !== undefined || dto.hashtags !== undefined) {
        // when only the caption changes, explicitly attached tags (not in the old caption) are kept
        const explicit = dto.hashtags ?? (await this.explicitTags(tx, videoId, video.caption));
        await this.hashtags.replace(
          tx,
          videoId,
          collectHashtags(dto.caption ?? video.caption, explicit, MAX_HASHTAGS_PER_VIDEO),
        );
      }
    });
    if (replacedCover && previousCover) await this.assets.release(previousCover);
    return this.viewOf(videoId, userId, locale);
  }

  async publish(userId: string, videoId: string, locale: Locale): Promise<VideoViewDto> {
    const video = await this.findOwned(userId, videoId);
    if (video.publishedAt) return this.viewOf(videoId, userId, locale);
    if (
      video.processingStatus === ProcessingStatus.FAILED ||
      video.processingStatus === ProcessingStatus.REJECTED
    ) {
      throw ApiException.conflict(
        'Processing failed; upload the video again',
        ErrorCode.VIDEO_NOT_READY,
      );
    }
    const publishedAt = new Date();
    const published = await this.prisma.$transaction(async (tx) => {
      // atomic against the worker finishing right now: only flag the request while not READY
      const flagged = await tx.video.updateMany({
        where: { id: videoId, processingStatus: { not: ProcessingStatus.READY } },
        data: { publishRequested: true },
      });
      if (flagged.count === 1) return false;
      return publishVideoTx(tx, video, publishedAt);
    });
    if (published) {
      this.events.emitPublished({ videoId, authorId: userId, trigger: 'manual', publishedAt });
    }
    return this.viewOf(videoId, userId, locale);
  }

  async unpublish(userId: string, videoId: string, locale: Locale): Promise<VideoViewDto> {
    const video = await this.findOwned(userId, videoId);
    await this.prisma.$transaction(async (tx) => {
      await unpublishVideoTx(tx, video);
      await tx.video.updateMany({ where: { id: videoId }, data: { publishRequested: false } });
    });
    return this.viewOf(videoId, userId, locale);
  }

  /** Soft delete; counters of other entities that depend on the video are corrected in the same transaction. */
  async remove(userId: string, videoId: string): Promise<void> {
    const video = await this.findOwned(userId, videoId);
    await this.prisma.$transaction(async (tx) => {
      const deleted = await tx.video.updateMany({
        where: { id: videoId, deletedAt: null },
        data: { deletedAt: new Date(), publishRequested: false },
      });
      if (deleted.count === 0) return;
      const fresh = await tx.video.findUniqueOrThrow({
        where: { id: videoId },
        select: { likesCount: true, publishedAt: true, moderationStatus: true },
      });
      const counted = fresh.moderationStatus !== 'REMOVED';
      if (fresh.publishedAt && counted) {
        await tx.profile.updateMany({
          where: { userId: video.authorId, videosCount: { gt: 0 } },
          data: { videosCount: { decrement: 1 } },
        });
      }
      if (fresh.likesCount > 0) {
        await tx.$executeRaw`UPDATE profiles SET "likesReceived" = GREATEST("likesReceived" - ${fresh.likesCount}, 0)
          WHERE "userId" = ${video.authorId}::uuid`;
      }
      if (counted) {
        const tags = await tx.videoHashtag.findMany({
          where: { videoId },
          select: { hashtagId: true },
        });
        await this.hashtags.decrement(
          tx,
          tags.map((t) => t.hashtagId),
        );
      }
    });
  }

  // ───────────────────────────── helpers ─────────────────────────────

  /** `where` fragment: published and visible to the viewer, or owned by them (any lifecycle state). */
  visibleOrOwn(viewerId: string | null): Prisma.VideoWhereInput {
    const visible = this.visibility.videoVisibleWhere(viewerId);
    return viewerId ? { OR: [visible, this.visibility.videoOwnerWhere(viewerId)] } : visible;
  }

  async findOwned(userId: string, videoId: string) {
    const video = await this.prisma.video.findFirst({
      where: { AND: [{ id: videoId }, this.visibility.videoOwnerWhere(userId)] },
    });
    if (!video) throw ApiException.notFound('Video not found');
    return video;
  }

  async viewOf(videoId: string, viewerId: string, locale: Locale): Promise<VideoViewDto> {
    const video = await this.prisma.video.findUniqueOrThrow({
      where: { id: videoId },
      include: videoViewInclude,
    });
    return this.presenter.toView(video, viewerId, { locale });
  }

  private async explicitTags(
    tx: Prisma.TransactionClient,
    videoId: string,
    oldCaption: string,
  ): Promise<string[]> {
    const current = await this.hashtags.current(tx, videoId);
    const inCaption = new Set(collectHashtags(oldCaption, [], MAX_HASHTAGS_PER_VIDEO));
    return current.filter((tag) => !inCaption.has(tag));
  }

  private assertTrim(start?: number, end?: number): void {
    if (start !== undefined && end !== undefined && end <= start) {
      throw ApiException.validation([
        { field: 'trimEndMs', message: 'trimEndMs must be greater than trimStartMs' },
      ]);
    }
  }

  private async assertCategory(categoryId: string | null | undefined): Promise<void> {
    if (!categoryId) return;
    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, isActive: true },
      select: { id: true },
    });
    if (!category) {
      throw ApiException.validation([{ field: 'categoryId', message: 'Unknown category' }]);
    }
  }
}
