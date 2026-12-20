import type { PrismaTx } from '../../database';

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
