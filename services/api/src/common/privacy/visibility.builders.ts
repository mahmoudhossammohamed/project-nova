import {
  ModerationStatus,
  Prisma,
  ProcessingStatus,
  Visibility,
} from '../../generated/prisma/client';
import { PUBLIC_USER_STATUSES } from '../auth/account-status';

/**
 * Pure Prisma `where` builders for the privacy rules (see docs/architecture/PRIVACY_AND_VISIBILITY.md).
 * They return fragments for ONE model; combine them with others using `AND: [...]`
 * (never spread two builders into one object – their keys may collide).
 */

/** Author/owner is ACTIVE and no block exists between them and the viewer (either direction). */
export function activeUnblockedUserWhere(viewerId: string | null): Prisma.UserWhereInput {
  const where: Prisma.UserWhereInput = { status: { in: PUBLIC_USER_STATUSES } };
  if (!viewerId) return where;
  return {
    ...where,
    blocksMade: { none: { blockedId: viewerId } },
    blocksReceived: { none: { blockerId: viewerId } },
  };
}

/** Users the viewer may see in lists/search: ACTIVE and not blocked either way (private accounts included). */
export function userVisibleWhere(viewerId: string | null): Prisma.UserWhereInput {
  return activeUnblockedUserWhere(viewerId);
}

const followedBy = (viewerId: string): Prisma.UserWhereInput => ({
  followers: { some: { followerId: viewerId } },
});

/**
 * Audience rules shared by videos, projects and stories, expressed on the content row:
 *  - PUBLIC     → everyone, except content of private accounts which only accepted followers/the author see
 *  - FOLLOWERS  → accepted followers and the author
 *  - PRIVATE    → only the author
 */
function audienceClauses<W>(
  viewerId: string | null,
  ownerIdField: string,
  ownerRelation: string,
): W[] {
  const clause = (c: Record<string, unknown>) => c as W;
  const clauses: W[] = [];
  if (viewerId) clauses.push(clause({ [ownerIdField]: viewerId }));
  clauses.push(clause({ visibility: Visibility.PUBLIC, [ownerRelation]: { isPrivate: false } }));
  if (viewerId) {
    clauses.push(clause({ visibility: Visibility.PUBLIC, [ownerRelation]: followedBy(viewerId) }));
    clauses.push(
      clause({ visibility: Visibility.FOLLOWERS, [ownerRelation]: followedBy(viewerId) }),
    );
  }
  return clauses;
}

/** Only the audience part of the video rule (no lifecycle/moderation conditions). */
export function videoAudienceWhere(viewerId: string | null): Prisma.VideoWhereInput {
  return { OR: audienceClauses<Prisma.VideoWhereInput>(viewerId, 'authorId', 'author') };
}

/**
 * Videos `viewerId` (or an anonymous caller) may see: published, READY, moderation ACTIVE, not deleted,
 * author ACTIVE, no block in either direction, and the audience rule of the video's visibility.
 */
export function videoVisibleWhere(viewerId: string | null): Prisma.VideoWhereInput {
  return {
    AND: [
      {
        deletedAt: null,
        publishedAt: { not: null },
        processingStatus: ProcessingStatus.READY,
        moderationStatus: ModerationStatus.ACTIVE,
        author: activeUnblockedUserWhere(viewerId),
      },
      videoAudienceWhere(viewerId),
    ],
  };
}

/** The owner's own view of their videos: everything that was not deleted or removed by moderation. */
export function videoOwnerWhere(ownerId: string): Prisma.VideoWhereInput {
  return {
    authorId: ownerId,
    deletedAt: null,
    moderationStatus: { not: ModerationStatus.REMOVED },
  };
}

/** Projects the viewer may see (same audience rule as videos). */
export function projectVisibleWhere(viewerId: string | null): Prisma.ProjectWhereInput {
  return {
    AND: [
      {
        deletedAt: null,
        moderationStatus: ModerationStatus.ACTIVE,
        owner: activeUnblockedUserWhere(viewerId),
      },
      { OR: audienceClauses<Prisma.ProjectWhereInput>(viewerId, 'ownerId', 'owner') },
    ],
  };
}

/** Active (not expired) stories the viewer may see. */
export function storyVisibleWhere(
  viewerId: string | null,
  now: Date = new Date(),
): Prisma.StoryWhereInput {
  return {
    AND: [
      {
        expiresAt: { gt: now },
        processingStatus: ProcessingStatus.READY,
        moderationStatus: ModerationStatus.ACTIVE,
        author: activeUnblockedUserWhere(viewerId),
      },
      { OR: audienceClauses<Prisma.StoryWhereInput>(viewerId, 'authorId', 'author') },
    ],
  };
}

/**
 * Comments the viewer may see: not deleted, moderation ACTIVE (the author also sees their own comments
 * pending review), author ACTIVE and not blocked either way, **and** the parent video visible to the viewer.
 */
export function commentVisibleWhere(viewerId: string | null): Prisma.CommentWhereInput {
  const moderation: Prisma.CommentWhereInput[] = [{ moderationStatus: ModerationStatus.ACTIVE }];
  if (viewerId)
    moderation.push({ authorId: viewerId, moderationStatus: ModerationStatus.PENDING_REVIEW });
  return {
    AND: [
      {
        deletedAt: null,
        author: activeUnblockedUserWhere(viewerId),
        video: videoVisibleWhere(viewerId),
      },
      { OR: moderation },
    ],
  };
}
