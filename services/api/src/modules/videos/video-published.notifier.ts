import { Injectable, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '../../config';
import { FeaturePortsService } from '../../common/ports';
import { PrismaService } from '../../database';
import { UserStatus, Visibility } from '../../generated/prisma/client';
import { VideoEventsService, type VideoPublishedEvent } from './video-events.service';

const BATCH_SIZE = 200;
/** Upper bound per publish so one video of a huge account cannot flood the notification pipeline. */
export const MAX_PUBLISH_RECIPIENTS = 5000;

/**
 * Sends `VIDEO_PUBLISHED` ("X posted a new video") to the author's followers when a video becomes public.
 * Recipients are read in keyset batches and notified batch by batch; the notifications module applies
 * blocks and the `followers` preferences. Disabled with `NOTIFY_FOLLOWERS_ON_PUBLISH=false`. Private
 * videos (and removed/held ones) notify nobody; followers-only videos notify the followers.
 */
@Injectable()
export class VideoPublishedNotifier implements OnModuleInit {
  constructor(
    private readonly events: VideoEventsService,
    private readonly prisma: PrismaService,
    private readonly ports: FeaturePortsService,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    this.events.onPublished(async (event) => void (await this.notifyFollowers(event)));
  }

  async notifyFollowers(event: VideoPublishedEvent): Promise<number> {
    if (!this.config.notifyFollowersOnPublish) return 0;
    const video = await this.prisma.video.findFirst({
      where: {
        id: event.videoId,
        deletedAt: null,
        moderationStatus: 'ACTIVE',
        visibility: { not: Visibility.PRIVATE },
        author: { status: UserStatus.ACTIVE },
      },
      select: { id: true, caption: true },
    });
    if (!video) return 0;

    let sent = 0;
    let cursor: string | undefined;
    while (sent < MAX_PUBLISH_RECIPIENTS) {
      const followers = await this.prisma.follow.findMany({
        where: { followingId: event.authorId, follower: { status: UserStatus.ACTIVE } },
        orderBy: { followerId: 'asc' },
        take: BATCH_SIZE,
        ...(cursor
          ? {
              cursor: {
                followerId_followingId: { followerId: cursor, followingId: event.authorId },
              },
              skip: 1,
            }
          : {}),
        select: { followerId: true },
      });
      if (followers.length === 0) break;
      await this.ports.notifyAll(
        followers.map((follower) => ({
          type: 'VIDEO_PUBLISHED' as const,
          recipientId: follower.followerId,
          actorId: event.authorId,
          entityType: 'video',
          entityId: video.id,
          data: { preview: (video.caption ?? '').slice(0, 80) },
        })),
      );
      sent += followers.length;
      cursor = followers[followers.length - 1]?.followerId;
      if (followers.length < BATCH_SIZE) break;
    }
    return sent;
  }
}
