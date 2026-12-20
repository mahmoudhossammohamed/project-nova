import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';

/**
 * Keeps `Hashtag` / `VideoHashtag` and `Hashtag.videosCount` (non-deleted, not moderation-removed videos using the tag) in sync,
 * inside the caller's transaction. Admin-blocked tags are silently not indexed.
 */
@Injectable()
export class VideoHashtagsService {
  /** Tags currently attached to the video. */
  async current(tx: Prisma.TransactionClient, videoId: string): Promise<string[]> {
    const rows = await tx.videoHashtag.findMany({
      where: { videoId },
      select: { hashtag: { select: { tag: true } } },
    });
    return rows.map((row) => row.hashtag.tag);
  }

  /** Makes the video's hashtags equal to `tags` (create/attach/detach + counters). */
  async replace(tx: Prisma.TransactionClient, videoId: string, tags: string[]): Promise<void> {
    if (tags.length > 0) {
      await tx.hashtag.createMany({ data: tags.map((tag) => ({ tag })), skipDuplicates: true });
    }
    const wanted = tags.length
      ? await tx.hashtag.findMany({
          where: { tag: { in: tags }, isBlocked: false },
          select: { id: true },
        })
      : [];
    const existing = await tx.videoHashtag.findMany({
      where: { videoId },
      select: { hashtagId: true },
    });
    const wantedIds = new Set(wanted.map((row) => row.id));
    const existingIds = new Set(existing.map((row) => row.hashtagId));
    const add = [...wantedIds].filter((id) => !existingIds.has(id)).sort();
    const remove = [...existingIds].filter((id) => !wantedIds.has(id)).sort();
    // moderation-removed videos do not count towards `videosCount` (restoring adds them back, see enforcement)
    const counted =
      (await tx.video.count({ where: { id: videoId, moderationStatus: { not: 'REMOVED' } } })) > 0;

    if (add.length > 0) {
      await tx.videoHashtag.createMany({
        data: add.map((hashtagId) => ({ videoId, hashtagId })),
        skipDuplicates: true,
      });
      if (counted) await this.increment(tx, add);
    }
    if (remove.length > 0) {
      await tx.videoHashtag.deleteMany({ where: { videoId, hashtagId: { in: remove } } });
      if (counted) await this.decrement(tx, remove);
    }
  }

  async increment(tx: Prisma.TransactionClient, hashtagIds: string[]): Promise<void> {
    if (hashtagIds.length === 0) return;
    await tx.hashtag.updateMany({
      where: { id: { in: [...hashtagIds].sort() } },
      data: { videosCount: { increment: 1 } },
    });
  }

  /** Counter decrement (never below 0), e.g. when a video is soft-deleted. */
  async decrement(tx: Prisma.TransactionClient, hashtagIds: string[]): Promise<void> {
    if (hashtagIds.length === 0) return;
    await tx.hashtag.updateMany({
      where: { id: { in: [...hashtagIds].sort() }, videosCount: { gt: 0 } },
      data: { videosCount: { decrement: 1 } },
    });
  }
}
