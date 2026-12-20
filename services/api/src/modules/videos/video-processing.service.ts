import { Injectable, Logger } from '@nestjs/common';
import type {
  StoryProcessingResult,
  VideoProcessingProgress,
  VideoProcessingResult,
} from '@nova/shared-contracts';
import { ErrorCode } from '@nova/shared-contracts';
import { ApiException } from '../../common/errors';
import { RedisService } from '../../common/redis';
import { PrismaService } from '../../database';
import { Prisma, ProcessingStatus } from '../../generated/prisma/client';
import { PROGRESS_TTL_SECONDS, progressKey } from './videos.service';
import { VideoEventsService } from './video-events.service';
import { publishVideoTx } from './video-publishing';

const MAX_ERROR_LENGTH = 500;
/** Monotonic progress: never moves backwards, whatever the order callbacks arrive in. */
const MAX_SCRIPT = `local cur = tonumber(redis.call('get', KEYS[1]) or '0'); local v = tonumber(ARGV[1]);
if v > cur then redis.call('set', KEYS[1], ARGV[1], 'EX', ARGV[2]); return v end return cur`;

export type CallbackOutcome = 'applied' | 'ignored';

/**
 * Applies the callbacks of the video/story workers (`/internal/*`). Every operation is idempotent:
 * repeating a callback (BullMQ retries, duplicated HTTP deliveries) leaves the same end state.
 */
@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly events: VideoEventsService,
  ) {}

  async progress(videoId: string, body: VideoProcessingProgress): Promise<CallbackOutcome> {
    const video = await this.findOrFail(videoId);
    if (
      video.processingStatus !== ProcessingStatus.UPLOADED &&
      video.processingStatus !== ProcessingStatus.PROCESSING
    ) {
      return 'ignored';
    }
    const value = Math.min(99, Math.max(0, Math.round(body.progress)));
    await this.redis.client.eval(
      MAX_SCRIPT,
      1,
      progressKey(videoId),
      String(value),
      String(PROGRESS_TTL_SECONDS),
    );
    if (video.processingStatus === ProcessingStatus.UPLOADED) {
      await this.prisma.video.updateMany({
        where: { id: videoId, processingStatus: ProcessingStatus.UPLOADED },
        data: { processingStatus: ProcessingStatus.PROCESSING },
      });
    }
    return 'applied';
  }

  async result(videoId: string, body: VideoProcessingResult): Promise<CallbackOutcome> {
    const video = await this.findOrFail(videoId);
    if (body.status === 'FAILED') return this.fail(video.id, body.error);

    for (const key of [body.hlsMasterKey, body.mp4Key, body.thumbnailKey]) {
      if (key) this.assertOwnKey(videoId, key);
    }
    for (const rendition of body.renditions ?? []) {
      this.assertOwnKey(videoId, rendition.playlistKey);
      if (rendition.mp4Key) this.assertOwnKey(videoId, rendition.mp4Key);
    }
    if (!body.hlsMasterKey && !body.mp4Key) {
      throw ApiException.validation([
        { field: 'hlsMasterKey', message: 'A READY result needs hlsMasterKey or mp4Key' },
      ]);
    }

    const now = new Date();
    const published = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.video.updateMany({
        where: {
          id: videoId,
          deletedAt: null,
          processingStatus: {
            in: [ProcessingStatus.UPLOADED, ProcessingStatus.PROCESSING, ProcessingStatus.FAILED],
          },
        },
        data: {
          processingStatus: ProcessingStatus.READY,
          processingError: null,
          durationMs: body.durationMs ?? null,
          width: body.width ?? null,
          height: body.height ?? null,
          sizeBytes: body.sizeBytes ?? null,
          mimeType: body.mimeType ?? undefined,
          hlsMasterKey: body.hlsMasterKey ?? null,
          mp4Key: body.mp4Key ?? null,
          thumbnailKey: body.thumbnailKey ?? null,
          renditions: (body.renditions ?? []) as unknown as Prisma.InputJsonValue,
        },
      });
      if (updated.count === 0) return null;
      const fresh = await tx.video.findUniqueOrThrow({
        where: { id: videoId },
        select: { authorId: true, publishRequested: true },
      });
      const didPublish =
        fresh.publishRequested &&
        (await publishVideoTx(tx, { id: videoId, authorId: fresh.authorId }, now));
      return { authorId: fresh.authorId, didPublish };
    });
    if (!published) return 'ignored';
    await this.redis.client.set(progressKey(videoId), '100', 'EX', PROGRESS_TTL_SECONDS);
    if (published.didPublish) {
      this.events.emitPublished({
        videoId,
        authorId: published.authorId,
        trigger: 'auto',
        publishedAt: now,
      });
    }
    return 'applied';
  }

  /** Story worker result: updates the processing fields of an existing story row. */
  async storyResult(storyId: string, body: StoryProcessingResult): Promise<CallbackOutcome> {
    const story = await this.prisma.story.findUnique({
      where: { id: storyId },
      select: { id: true },
    });
    if (!story) throw new ApiException(404, ErrorCode.NOT_FOUND, 'Story not found');
    if (body.status === 'FAILED') {
      const failed = await this.prisma.story.updateMany({
        where: { id: storyId, processingStatus: { not: ProcessingStatus.READY } },
        data: { processingStatus: ProcessingStatus.FAILED },
      });
      return failed.count > 0 ? 'applied' : 'ignored';
    }
    if (!body.mediaKey) {
      throw ApiException.validation([
        { field: 'mediaKey', message: 'A READY result needs mediaKey' },
      ]);
    }
    await this.prisma.story.update({
      where: { id: storyId },
      data: {
        processingStatus: ProcessingStatus.READY,
        mediaKey: body.mediaKey,
        thumbnailKey: body.thumbnailKey ?? null,
        durationMs: body.durationMs ?? null,
      },
    });
    return 'applied';
  }

  private async fail(videoId: string, error: string | undefined): Promise<CallbackOutcome> {
    const updated = await this.prisma.video.updateMany({
      where: {
        id: videoId,
        processingStatus: { in: [ProcessingStatus.UPLOADED, ProcessingStatus.PROCESSING] },
      },
      data: {
        processingStatus: ProcessingStatus.FAILED,
        processingError: (error ?? 'Processing failed').slice(0, MAX_ERROR_LENGTH),
        publishRequested: false,
      },
    });
    if (updated.count > 0)
      this.logger.warn(`Video ${videoId} processing failed: ${error ?? 'unknown'}`);
    return updated.count > 0 ? 'applied' : 'ignored';
  }

  /** `404` unknown, `410` soft-deleted (the worker should discard its job). */
  private async findOrFail(videoId: string) {
    const video = await this.prisma.video.findUnique({
      where: { id: videoId },
      select: { id: true, deletedAt: true, processingStatus: true },
    });
    if (!video) throw new ApiException(404, ErrorCode.NOT_FOUND, 'Video not found');
    if (video.deletedAt)
      throw new ApiException(410, ErrorCode.CONTENT_REMOVED, 'Video was deleted');
    return video;
  }

  private assertOwnKey(videoId: string, key: string): void {
    const prefix = `videos/${videoId}/`;
    if (!key.startsWith(prefix) || key.includes('..')) {
      throw ApiException.validation([{ field: 'key', message: `Key must be under ${prefix}` }]);
    }
  }
}
