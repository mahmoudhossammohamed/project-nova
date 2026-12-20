import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@nova/shared-contracts';
import { ApiException } from '../../common/errors';
import { RelationshipsService } from '../../common/privacy';
import { PrismaService } from '../../database';
import { FollowRequestStatus } from '../../generated/prisma/client';
import { adjustFollowCounters, lockUserPair } from './social.internal';

@Injectable()
export class BlocksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationships: RelationshipsService,
  ) {}

  /**
   * Idempotent. Removes follows in both directions (counters corrected) and cancels pending requests in
   * both directions in the same transaction, then drops the cached block lists of both users.
   */
  async block(blockerId: string, targetId: string): Promise<void> {
    if (blockerId === targetId) {
      throw ApiException.badRequest('You cannot block yourself', ErrorCode.CANNOT_TARGET_SELF);
    }
    const target = await this.prisma.user.findUnique({
      where: { id: targetId },
      select: { id: true },
    });
    if (!target) throw ApiException.notFound('User not found');

    await this.prisma.$transaction(async (tx) => {
      await lockUserPair(tx, blockerId, targetId);
      await tx.block.createMany({
        data: { blockerId, blockedId: targetId },
        skipDuplicates: true,
      });
      const edges = await tx.follow.findMany({
        where: {
          OR: [
            { followerId: blockerId, followingId: targetId },
            { followerId: targetId, followingId: blockerId },
          ],
        },
        select: { followerId: true, followingId: true },
      });
      for (const edge of edges) {
        const removed = await tx.follow.deleteMany({
          where: { followerId: edge.followerId, followingId: edge.followingId },
        });
        if (removed.count === 1) {
          await adjustFollowCounters(tx, edge.followerId, edge.followingId, -1);
        }
      }
      await tx.followRequest.updateMany({
        where: {
          status: FollowRequestStatus.PENDING,
          OR: [
            { requesterId: blockerId, targetId },
            { requesterId: targetId, targetId: blockerId },
          ],
        },
        data: { status: FollowRequestStatus.CANCELED, respondedAt: new Date() },
      });
    });
    await this.relationships.invalidateBlockCache(blockerId, targetId);
  }

  /** Idempotent. Follows are not restored. */
  async unblock(blockerId: string, targetId: string): Promise<void> {
    await this.prisma.block.deleteMany({ where: { blockerId, blockedId: targetId } });
    await this.relationships.invalidateBlockCache(blockerId, targetId);
  }
}
