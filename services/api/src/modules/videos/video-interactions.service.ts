import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ApiException } from '../../common/errors';
import { FeaturePortsService } from '../../common/ports';
import type { ReportInputDto } from '../../common/ports/report.dto';
import { VisibilityService } from '../../common/privacy';
import { RedisService } from '../../common/redis';
import { AppConfigService } from '../../config';
import { PrismaService } from '../../database';
import {
  NotificationType,
  Prisma,
  ReportTargetType,
  type ShareChannel,
} from '../../generated/prisma/client';
import { EventsService } from '../events/events.service';
import { AFFINITY_EVENT_WEIGHTS } from '../feed/feed.config';
import { AffinityService } from './affinity.service';
import type {
  LikeStateDto,
  NotInterestedStateDto,
  SaveStateDto,
  ShareResultDto,
  VideoViewEventDto,
} from './dto/video.dto';

/** A viewer counts once per video per 30 minutes. */
export const VIEW_DEDUPE_SECONDS = 30 * 60;
const viewKey = (videoId: string, who: string): string => `video:view:${videoId}:${who}`;

/** Likes, saves, shares, views and reports of videos the caller is allowed to see. */
@Injectable()
export class VideoInteractionsService {
  private readonly logger = new Logger(VideoInteractionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VisibilityService,
    private readonly redis: RedisService,
    private readonly affinity: AffinityService,
    private readonly ports: FeaturePortsService,
    private readonly config: AppConfigService,
    private readonly events: EventsService,
  ) {}

  /** Published video visible to the viewer (blocks, privacy and moderation enforced) or `404`. */
  async findVisible(viewerId: string | null, videoId: string) {
    const video = await this.prisma.video.findFirst({
      where: { AND: [{ id: videoId }, this.visibility.videoVisibleWhere(viewerId)] },
      select: { id: true, authorId: true, categoryId: true },
    });
    if (!video) throw ApiException.notFound('Video not found');
    return video;
  }

  // ───────────────────────────── likes ─────────────────────────────

  async like(userId: string, videoId: string): Promise<LikeStateDto> {
    const video = await this.findVisible(userId, videoId);
    const created = await this.prisma.$transaction(async (tx) => {
      const result = await tx.videoLike.createMany({
        data: { userId, videoId },
        skipDuplicates: true,
      });
      if (result.count === 1) {
        await tx.video.update({ where: { id: videoId }, data: { likesCount: { increment: 1 } } });
        await tx.profile.updateMany({
          where: { userId: video.authorId },
          data: { likesReceived: { increment: 1 } },
        });
        await this.affinity.bump(userId, video.categoryId, AFFINITY_EVENT_WEIGHTS.like, tx);
      }
      return result.count === 1;
    });
    if (created) this.events.emitServer({ type: 'like_created', userId, videoId });
    if (created && video.authorId !== userId) {
      await this.ports.notify({
        type: NotificationType.VIDEO_LIKE,
        recipientId: video.authorId,
        actorId: userId,
        entityType: 'video',
        entityId: videoId,
      });
    }
    return { liked: true, likesCount: await this.counter(videoId, 'likesCount') };
  }

  async unlike(userId: string, videoId: string): Promise<LikeStateDto> {
    const video = await this.findVisible(userId, videoId);
    const removed = await this.prisma.$transaction(async (tx) => {
      const result = await tx.videoLike.deleteMany({ where: { userId, videoId } });
      if (result.count === 1) {
        await tx.video.updateMany({
          where: { id: videoId, likesCount: { gt: 0 } },
          data: { likesCount: { decrement: 1 } },
        });
        await tx.profile.updateMany({
          where: { userId: video.authorId, likesReceived: { gt: 0 } },
          data: { likesReceived: { decrement: 1 } },
        });
        await this.affinity.bump(userId, video.categoryId, -AFFINITY_EVENT_WEIGHTS.like, tx);
      }
      return result.count === 1;
    });
    if (removed) this.events.emitServer({ type: 'like_removed', userId, videoId });
    return { liked: false, likesCount: await this.counter(videoId, 'likesCount') };
  }

  // ───────────────────────────── saves ─────────────────────────────

  async save(userId: string, videoId: string): Promise<SaveStateDto> {
    const video = await this.findVisible(userId, videoId);
    const saved = await this.prisma.$transaction(async (tx) => {
      const result = await tx.videoSave.createMany({
        data: { userId, videoId },
        skipDuplicates: true,
      });
      if (result.count === 1) {
        await tx.video.update({ where: { id: videoId }, data: { savesCount: { increment: 1 } } });
        await this.affinity.bump(userId, video.categoryId, AFFINITY_EVENT_WEIGHTS.save, tx);
      }
      return result.count === 1;
    });
    if (saved) this.events.emitServer({ type: 'bookmark_created', userId, videoId });
    return { saved: true, savesCount: await this.counter(videoId, 'savesCount') };
  }

  async unsave(userId: string, videoId: string): Promise<SaveStateDto> {
    const video = await this.findVisible(userId, videoId);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.videoSave.deleteMany({ where: { userId, videoId } });
      if (result.count === 1) {
        await tx.video.updateMany({
          where: { id: videoId, savesCount: { gt: 0 } },
          data: { savesCount: { decrement: 1 } },
        });
        await this.affinity.bump(userId, video.categoryId, -AFFINITY_EVENT_WEIGHTS.save, tx);
      }
    });
    return { saved: false, savesCount: await this.counter(videoId, 'savesCount') };
  }

  // ───────────────────────────── negative feedback ─────────────────────────────

  /**
   * "Not interested": hides the video from this viewer's For You feed (also inside cached snapshots),
   * down-weights its author in ranking and lowers the category affinity. Idempotent.
   */
  async notInterested(userId: string, videoId: string): Promise<NotInterestedStateDto> {
    const video = await this.findVisible(userId, videoId);
    if (video.authorId === userId) {
      throw ApiException.badRequest('You cannot hide your own video');
    }
    const hidden = await this.prisma.$transaction(async (tx) => {
      const result = await tx.videoFeedback.createMany({
        data: { userId, videoId },
        skipDuplicates: true,
      });
      if (result.count === 1) {
        await this.affinity.bump(
          userId,
          video.categoryId,
          AFFINITY_EVENT_WEIGHTS.notInterested,
          tx,
        );
      }
      return result.count === 1;
    });
    if (hidden) this.events.emitServer({ type: 'not_interested', userId, videoId });
    return { notInterested: true };
  }

  /** Undo. The affinity decrease is reverted too, so a quick undo leaves no trace. */
  async undoNotInterested(userId: string, videoId: string): Promise<NotInterestedStateDto> {
    const video = await this.prisma.video.findUnique({
      where: { id: videoId },
      select: { categoryId: true },
    });
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.videoFeedback.deleteMany({ where: { userId, videoId } });
      if (result.count === 1 && video) {
        await this.affinity.bump(
          userId,
          video.categoryId,
          -AFFINITY_EVENT_WEIGHTS.notInterested,
          tx,
        );
      }
    });
    return { notInterested: false };
  }

  // ───────────────────────────── views / shares / reports ─────────────────────────────

  /**
   * Records a qualifying view. Deduplicated per viewer (or per IP for anonymous callers) and video for
   * 30 minutes with an atomic Redis `SET NX`; the video owner's own views are ignored.
   */
  async recordView(
    viewerId: string | null,
    videoId: string,
    event: VideoViewEventDto,
    clientIp: string | undefined,
  ): Promise<void> {
    const video = await this.findVisible(viewerId, videoId);
    if (viewerId === video.authorId) return;
    const who =
      viewerId ??
      `ip:${createHash('sha256')
        .update(clientIp ?? 'unknown')
        .digest('hex')
        .slice(0, 24)}`;
    // Without the dedupe key a view cannot be counted safely (replays would inflate counters), so during
    // a Redis outage views are acknowledged but not counted: counter integrity over completeness.
    if (!this.redis.available) return;
    let first: string | null;
    try {
      first = await this.redis.client.set(
        viewKey(videoId, who),
        '1',
        'EX',
        VIEW_DEDUPE_SECONDS,
        'NX',
      );
    } catch (err) {
      this.logger.warn(`view not counted (dedupe unavailable): ${String(err)}`);
      return;
    }
    if (first !== 'OK') return;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.videoView.create({
          data: {
            videoId,
            viewerId,
            watchedMs: event.watchedMs,
            completed: event.completed,
          },
        });
        await tx.video.update({ where: { id: videoId }, data: { viewsCount: { increment: 1 } } });
        if (viewerId) {
          await this.affinity.bump(
            viewerId,
            video.categoryId,
            event.completed ? AFFINITY_EVENT_WEIGHTS.completedView : AFFINITY_EVENT_WEIGHTS.view,
            tx,
          );
        }
      });
    } catch (err) {
      await this.redis.client.del(viewKey(videoId, who));
      throw err;
    }
  }

  async share(
    viewerId: string | null,
    videoId: string,
    channel: ShareChannel,
  ): Promise<ShareResultDto> {
    const video = await this.findVisible(viewerId, videoId);
    await this.prisma.$transaction(async (tx) => {
      await tx.videoShare.create({ data: { videoId, userId: viewerId, channel } });
      await tx.video.update({ where: { id: videoId }, data: { sharesCount: { increment: 1 } } });
      if (viewerId) {
        await this.affinity.bump(viewerId, video.categoryId, AFFINITY_EVENT_WEIGHTS.share, tx);
      }
    });
    this.events.emitServer({
      type: 'share_created',
      userId: viewerId,
      videoId,
      properties: { channel },
    });
    return {
      sharesCount: await this.counter(videoId, 'sharesCount'),
      shareUrl: `${this.config.appPublicUrl}/v/${videoId}`,
    };
  }

  async report(userId: string, videoId: string, dto: ReportInputDto): Promise<{ id: string }> {
    const video = await this.findVisible(userId, videoId);
    if (video.authorId === userId) {
      throw ApiException.badRequest('You cannot report your own video');
    }
    return this.ports.submitReport({
      reporterId: userId,
      targetType: ReportTargetType.VIDEO,
      targetId: videoId,
      targetUserId: video.authorId,
      reason: dto.reason,
      details: dto.details ?? null,
    });
  }

  private async counter(
    videoId: string,
    field: 'likesCount' | 'savesCount' | 'sharesCount',
  ): Promise<number> {
    const row = await this.prisma.video.findUnique({
      where: { id: videoId },
      select: {
        likesCount: true,
        savesCount: true,
        sharesCount: true,
      } satisfies Prisma.VideoSelect,
    });
    return row?.[field] ?? 0;
  }
}
