import { Injectable } from '@nestjs/common';
import { FollowRequestStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { CacheService } from '../redis/cache.service';

/** How the viewer relates to another user (contract `UserSummary.viewer`). */
export interface UserRelation {
  /** The viewer has an accepted follow of the user. */
  isFollowing: boolean;
  /** The user follows the viewer. */
  isFollowedBy: boolean;
  /** The viewer has a PENDING follow request towards the (private) user. */
  isFollowRequested: boolean;
  /** A block exists in EITHER direction. */
  isBlocked: boolean;
  /** Both follow each other. */
  isMutual: boolean;
}

export const NO_RELATION: Readonly<UserRelation> = Object.freeze({
  isFollowing: false,
  isFollowedBy: false,
  isFollowRequested: false,
  isBlocked: false,
  isMutual: false,
});

const BLOCKED_IDS_TTL_SECONDS = 30;
const blockedKey = (userId: string) => `blocked-ids:${userId}`;

/**
 * Viewer ↔ user relations, resolved in batches (never per user).
 *
 * The blocked-id cache is short-lived (30 s); the social module MUST call `invalidateBlockCache(a, b)`
 * whenever a block is created or removed.
 */
@Injectable()
export class RelationshipsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  /**
   * Relations of `viewerId` to every id in `userIds` using exactly three queries (follows, pending
   * requests, blocks) regardless of how many ids are passed. The result contains an entry for each
   * requested id (all-false for anonymous viewers and for the viewer themself).
   */
  async getRelations(
    viewerId: string | null | undefined,
    userIds: string[],
  ): Promise<Map<string, UserRelation>> {
    const ids = [...new Set(userIds)].filter((id) => id !== viewerId);
    const result = new Map<string, UserRelation>();
    for (const id of userIds) result.set(id, { ...NO_RELATION });
    if (!viewerId || ids.length === 0) return result;

    const [follows, requests, blocks] = await Promise.all([
      this.prisma.follow.findMany({
        where: {
          OR: [
            { followerId: viewerId, followingId: { in: ids } },
            { followerId: { in: ids }, followingId: viewerId },
          ],
        },
        select: { followerId: true, followingId: true },
      }),
      this.prisma.followRequest.findMany({
        where: {
          requesterId: viewerId,
          targetId: { in: ids },
          status: FollowRequestStatus.PENDING,
        },
        select: { targetId: true },
      }),
      this.prisma.block.findMany({
        where: {
          OR: [
            { blockerId: viewerId, blockedId: { in: ids } },
            { blockerId: { in: ids }, blockedId: viewerId },
          ],
        },
        select: { blockerId: true, blockedId: true },
      }),
    ]);

    for (const f of follows) {
      if (f.followerId === viewerId) result.get(f.followingId)!.isFollowing = true;
      else result.get(f.followerId)!.isFollowedBy = true;
    }
    for (const r of requests) result.get(r.targetId)!.isFollowRequested = true;
    for (const b of blocks)
      result.get(b.blockerId === viewerId ? b.blockedId : b.blockerId)!.isBlocked = true;
    for (const relation of result.values())
      relation.isMutual = relation.isFollowing && relation.isFollowedBy;
    return result;
  }

  async getRelation(viewerId: string | null | undefined, userId: string): Promise<UserRelation> {
    return (await this.getRelations(viewerId, [userId])).get(userId) ?? { ...NO_RELATION };
  }

  /** `true` when `a` blocked `b` or `b` blocked `a`. Uncached – use for write paths (follow, message…). */
  async isBlockedEitherWay(a: string, b: string): Promise<boolean> {
    if (a === b) return false;
    const count = await this.prisma.block.count({
      where: {
        OR: [
          { blockerId: a, blockedId: b },
          { blockerId: b, blockedId: a },
        ],
      },
    });
    return count > 0;
  }

  /** Ids the viewer blocked plus ids that blocked the viewer (short cache). Use for exclusion lists. */
  async getBlockedUserIds(viewerId: string): Promise<string[]> {
    return this.cache.remember(blockedKey(viewerId), BLOCKED_IDS_TTL_SECONDS, async () => {
      const rows = await this.prisma.block.findMany({
        where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] },
        select: { blockerId: true, blockedId: true },
      });
      return [...new Set(rows.map((r) => (r.blockerId === viewerId ? r.blockedId : r.blockerId)))];
    });
  }

  async invalidateBlockCache(...userIds: string[]): Promise<void> {
    await this.cache.del(...userIds.map(blockedKey));
  }

  /** Whether `followerId` has an accepted follow of `followingId`. */
  async isFollowing(followerId: string, followingId: string): Promise<boolean> {
    if (followerId === followingId) return false;
    const follow = await this.prisma.follow.findUnique({
      where: { followerId_followingId: { followerId, followingId } },
      select: { followerId: true },
    });
    return follow !== null;
  }
}
