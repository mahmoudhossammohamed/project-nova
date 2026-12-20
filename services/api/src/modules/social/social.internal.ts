import type { PrismaTx } from '../../database';
import { FollowRequestStatus, UserStatus } from '../../generated/prisma/client';

/**
 * Serialises every write that changes the relationship of one pair of users (follow, unfollow, request
 * accept, block …) so a block can never interleave with a follow of the same pair and duplicate requests
 * are applied one after the other. The lock is released when the transaction ends.
 */
export async function lockUserPair(tx: PrismaTx, a: string, b: string): Promise<void> {
  const key = a < b ? `${a}:${b}` : `${b}:${a}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/** Adjusts the follower/following counters of an accepted follow edge (never below zero). */
export async function adjustFollowCounters(
  tx: PrismaTx,
  followerId: string,
  followingId: string,
  delta: 1 | -1,
): Promise<void> {
  await tx.$executeRaw`UPDATE profiles SET "followingCount" = GREATEST("followingCount" + ${delta}, 0)
    WHERE "userId" = ${followerId}::uuid`;
  await tx.$executeRaw`UPDATE profiles SET "followersCount" = GREATEST("followersCount" + ${delta}, 0)
    WHERE "userId" = ${followingId}::uuid`;
}

/**
 * Accepts every pending follow request of `targetId` (private → public switch) with the same locking and
 * counter rules as `FollowService.acceptRequest`: one pair lock per requester (taken in a stable order so
 * parallel switches cannot deadlock), requests of inactive or blocked users are cancelled instead.
 * Returns the ids of the requesters that now follow `targetId` (they must receive FOLLOW_REQUEST_ACCEPTED).
 */
export async function acceptPendingRequests(tx: PrismaTx, targetId: string): Promise<string[]> {
  const pending = await tx.followRequest.findMany({
    where: { targetId, status: FollowRequestStatus.PENDING },
    select: { id: true, requesterId: true },
    orderBy: { requesterId: 'asc' },
  });
  const acceptedFollowers: string[] = [];
  for (const request of pending) {
    await lockUserPair(tx, request.requesterId, targetId);
    const claimed = await tx.followRequest.updateMany({
      where: { id: request.id, status: FollowRequestStatus.PENDING },
      data: { status: FollowRequestStatus.ACCEPTED, respondedAt: new Date() },
    });
    if (claimed.count === 0) continue;
    const [requester, block] = await Promise.all([
      tx.user.findUnique({ where: { id: request.requesterId }, select: { status: true } }),
      tx.block.findFirst({
        where: {
          OR: [
            { blockerId: targetId, blockedId: request.requesterId },
            { blockerId: request.requesterId, blockedId: targetId },
          ],
        },
        select: { blockerId: true },
      }),
    ]);
    if (requester?.status !== UserStatus.ACTIVE || block) {
      await tx.followRequest.update({
        where: { id: request.id },
        data: { status: FollowRequestStatus.CANCELED },
      });
      continue;
    }
    const created = await tx.follow.createMany({
      data: { followerId: request.requesterId, followingId: targetId },
      skipDuplicates: true,
    });
    if (created.count === 1) {
      await adjustFollowCounters(tx, request.requesterId, targetId, 1);
      acceptedFollowers.push(request.requesterId);
    }
  }
  return acceptedFollowers;
}
