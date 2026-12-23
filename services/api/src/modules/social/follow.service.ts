import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@nova/shared-contracts';
import { ApiException } from '../../common/errors';
import { isPublicStatus } from '../../common/auth/account-status';
import { FeaturePortsService } from '../../common/ports';
import { PrismaService } from '../../database';
import { FollowRequestStatus, UserStatus } from '../../generated/prisma/client';
import { EventsService } from '../events/events.service';
import type { FollowStatusDto } from './dto/social.dto';
import { adjustFollowCounters, lockUserPair } from './social.internal';

/** Marker: the requester is no longer active, the request was cancelled instead of accepted. */
const GONE = Symbol('GONE');

type FollowOutcome =
  | { status: 'FOLLOWING'; created: boolean }
  | { status: 'REQUESTED'; created: boolean; requestId: string };

/**
 * Follow graph writes. Every mutation runs in one transaction that holds the pair lock, so counters
 * (`Profile.followersCount/followingCount`) always match the accepted `Follow` rows – also for parallel
 * duplicate requests – and never interleave with a block of the same pair.
 */
@Injectable()
export class FollowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ports: FeaturePortsService,
    private readonly events: EventsService,
  ) {}

  /** Idempotent. Private targets get a pending `FollowRequest` instead of a `Follow`. */
  async follow(actorId: string, targetId: string): Promise<FollowStatusDto> {
    if (actorId === targetId) {
      throw ApiException.badRequest('You cannot follow yourself', ErrorCode.CANNOT_TARGET_SELF);
    }
    const outcome = await this.prisma.$transaction(async (tx): Promise<FollowOutcome> => {
      await lockUserPair(tx, actorId, targetId);
      const target = await tx.user.findUnique({
        where: { id: targetId },
        select: { isPrivate: true, status: true },
      });
      if (!target || !isPublicStatus(target.status)) {
        throw ApiException.notFound('User not found');
      }
      const blocks = await tx.block.findMany({
        where: {
          OR: [
            { blockerId: actorId, blockedId: targetId },
            { blockerId: targetId, blockedId: actorId },
          ],
        },
        select: { blockerId: true },
      });
      if (blocks.length > 0) {
        // Never reveal that the other user blocked the caller.
        if (blocks.some((block) => block.blockerId === actorId)) {
          throw ApiException.forbidden('You blocked this user', ErrorCode.USER_BLOCKED);
        }
        throw ApiException.notFound('User not found');
      }

      const existing = await tx.follow.findUnique({
        where: { followerId_followingId: { followerId: actorId, followingId: targetId } },
        select: { followerId: true },
      });
      if (existing) return { status: 'FOLLOWING', created: false };

      const now = new Date();
      if (!target.isPrivate) {
        const created = await tx.follow.createMany({
          data: { followerId: actorId, followingId: targetId },
          skipDuplicates: true,
        });
        if (created.count === 1) await adjustFollowCounters(tx, actorId, targetId, 1);
        await tx.followRequest.updateMany({
          where: { requesterId: actorId, targetId, status: FollowRequestStatus.PENDING },
          data: { status: FollowRequestStatus.ACCEPTED, respondedAt: now },
        });
        return { status: 'FOLLOWING', created: created.count === 1 };
      }

      const inserted = await tx.followRequest.createMany({
        data: { requesterId: actorId, targetId },
        skipDuplicates: true,
      });
      let renewed = 0;
      if (inserted.count === 0) {
        ({ count: renewed } = await tx.followRequest.updateMany({
          where: {
            requesterId: actorId,
            targetId,
            status: { not: FollowRequestStatus.PENDING },
          },
          data: { status: FollowRequestStatus.PENDING, respondedAt: null, createdAt: now },
        }));
      }
      const request = await tx.followRequest.findUniqueOrThrow({
        where: { requesterId_targetId: { requesterId: actorId, targetId } },
        select: { id: true },
      });
      return { status: 'REQUESTED', created: inserted.count + renewed > 0, requestId: request.id };
    });

    if (outcome.created && outcome.status === 'FOLLOWING') {
      this.events.emitServer({
        type: 'follow_created',
        userId: actorId,
        properties: { targetUserId: targetId },
      });
    }
    if (outcome.created) {
      await this.ports.notify(
        outcome.status === 'FOLLOWING'
          ? {
              type: 'NEW_FOLLOWER',
              recipientId: targetId,
              actorId,
              entityType: 'user',
              entityId: actorId,
            }
          : {
              type: 'FOLLOW_REQUEST',
              recipientId: targetId,
              actorId,
              entityType: 'follow_request',
              entityId: outcome.requestId,
              data: { requestId: outcome.requestId },
            },
      );
    }
    return { status: outcome.status };
  }

  /** Unfollows or cancels a pending request. Idempotent. */
  async unfollow(actorId: string, targetId: string): Promise<void> {
    if (actorId === targetId) return;
    const unfollowed = await this.prisma.$transaction(async (tx) => {
      await lockUserPair(tx, actorId, targetId);
      const removed = await tx.follow.deleteMany({
        where: { followerId: actorId, followingId: targetId },
      });
      if (removed.count === 1) await adjustFollowCounters(tx, actorId, targetId, -1);
      await tx.followRequest.updateMany({
        where: { requesterId: actorId, targetId, status: FollowRequestStatus.PENDING },
        data: { status: FollowRequestStatus.CANCELED, respondedAt: new Date() },
      });
      return removed.count === 1;
    });
    if (unfollowed) {
      this.events.emitServer({
        type: 'follow_removed',
        userId: actorId,
        properties: { targetUserId: targetId },
      });
    }
  }

  /** The signed-in user removes `followerId` from their followers. Idempotent. */
  async removeFollower(userId: string, followerId: string): Promise<void> {
    if (userId === followerId) return;
    await this.prisma.$transaction(async (tx) => {
      await lockUserPair(tx, userId, followerId);
      const removed = await tx.follow.deleteMany({
        where: { followerId, followingId: userId },
      });
      if (removed.count === 1) await adjustFollowCounters(tx, followerId, userId, -1);
    });
  }

  /** Target only. Creates the `Follow` and updates the counters atomically. Accepting twice is a no-op. */
  async acceptRequest(targetId: string, requestId: string): Promise<void> {
    const accepted = await this.prisma.$transaction(async (tx) => {
      const request = await tx.followRequest.findUnique({
        where: { id: requestId },
        select: { requesterId: true, targetId: true },
      });
      if (!request || request.targetId !== targetId) {
        throw ApiException.notFound('Follow request not found');
      }
      await lockUserPair(tx, request.requesterId, targetId);
      const claimed = await tx.followRequest.updateMany({
        where: { id: requestId, status: FollowRequestStatus.PENDING },
        data: { status: FollowRequestStatus.ACCEPTED, respondedAt: new Date() },
      });
      if (claimed.count === 0) {
        const current = await tx.followRequest.findUnique({
          where: { id: requestId },
          select: { status: true },
        });
        if (current?.status === FollowRequestStatus.ACCEPTED) return null;
        throw ApiException.notFound('Follow request not found');
      }
      const requester = await tx.user.findUnique({
        where: { id: request.requesterId },
        select: { status: true },
      });
      if (requester?.status !== UserStatus.ACTIVE) {
        await tx.followRequest.update({
          where: { id: requestId },
          data: { status: FollowRequestStatus.CANCELED },
        });
        return GONE;
      }
      const created = await tx.follow.createMany({
        data: { followerId: request.requesterId, followingId: targetId },
        skipDuplicates: true,
      });
      if (created.count === 1) await adjustFollowCounters(tx, request.requesterId, targetId, 1);
      return request.requesterId;
    });
    if (accepted === GONE) throw ApiException.notFound('Follow request not found');
    if (accepted) {
      await this.ports.notify({
        type: 'FOLLOW_REQUEST_ACCEPTED',
        recipientId: accepted,
        actorId: targetId,
        entityType: 'user',
        entityId: targetId,
      });
    }
  }

  /** Target only. Rejecting twice is a no-op; the requester may ask again later. */
  async rejectRequest(targetId: string, requestId: string): Promise<void> {
    const rejected = await this.prisma.followRequest.updateMany({
      where: { id: requestId, targetId, status: FollowRequestStatus.PENDING },
      data: { status: FollowRequestStatus.REJECTED, respondedAt: new Date() },
    });
    if (rejected.count === 1) return;
    const current = await this.prisma.followRequest.findFirst({
      where: { id: requestId, targetId },
      select: { status: true },
    });
    if (current?.status !== FollowRequestStatus.REJECTED) {
      throw ApiException.notFound('Follow request not found');
    }
  }
}
