import type { Prisma } from '../../generated/prisma/client';
import { ProcessingStatus } from '../../generated/prisma/client';

/**
 * Draft → published transition, atomic and idempotent. `Profile.videosCount` (published, non-deleted videos
 * that moderation has not removed) changes only when the row really changed. Returns whether this call
 * published the video.
 */
export async function publishVideoTx(
  tx: Prisma.TransactionClient,
  video: { id: string; authorId: string },
  now: Date,
): Promise<boolean> {
  const result = await tx.video.updateMany({
    where: {
      id: video.id,
      publishedAt: null,
      deletedAt: null,
      processingStatus: ProcessingStatus.READY,
    },
    data: { publishedAt: now, publishRequested: false },
  });
  if (result.count === 0) return false;
  if (await isCountedByModeration(tx, video.id)) {
    await tx.profile.updateMany({
      where: { userId: video.authorId },
      data: { videosCount: { increment: 1 } },
    });
  }
  return true;
}

/** Published → draft; clears `publishRequested`. Returns whether the video was published before. */
export async function unpublishVideoTx(
  tx: Prisma.TransactionClient,
  video: { id: string; authorId: string },
): Promise<boolean> {
  const result = await tx.video.updateMany({
    where: { id: video.id, publishedAt: { not: null }, deletedAt: null },
    data: { publishedAt: null, publishRequested: false },
  });
  if (result.count === 0) return false;
  if (await isCountedByModeration(tx, video.id)) {
    await tx.profile.updateMany({
      where: { userId: video.authorId, videosCount: { gt: 0 } },
      data: { videosCount: { decrement: 1 } },
    });
  }
  return true;
}

/** Videos removed by moderation are excluded from `Profile.videosCount` and `Hashtag.videosCount`. */
async function isCountedByModeration(tx: Prisma.TransactionClient, videoId: string) {
  return (
    (await tx.video.count({ where: { id: videoId, moderationStatus: { not: 'REMOVED' } } })) > 0
  );
}
