import { Injectable } from '@nestjs/common';
import { Prisma, UserStatus } from '../../generated/prisma/client';
import { isPublicStatus } from '../auth/account-status';
import { RelationshipsService, type UserRelation } from './relationships.service';
import {
  commentVisibleWhere,
  projectVisibleWhere,
  storyVisibleWhere,
  userVisibleWhere,
  videoAudienceWhere,
  videoOwnerWhere,
  videoVisibleWhere,
} from './visibility.builders';

/** Result of `getUserAccess` – how much of a user's content the viewer may see. */
export type UserAccess =
  /** The viewer is the user. */
  | 'SELF'
  /** Public account, or private account followed (accepted) by the viewer. */
  | 'ALLOWED'
  /** Private account the viewer does not follow: header info only (`canViewContent=false`). */
  | 'PRIVATE'
  /** A block exists in either direction: behave as if the user does not exist (404). */
  | 'BLOCKED'
  /** The account is not ACTIVE (suspended, banned, pending deletion, deleted): 404. */
  | 'UNAVAILABLE';

export interface AccessTarget {
  id: string;
  isPrivate: boolean;
  status: UserStatus;
}

/**
 * Pure access decision once the viewer↔target relation is known (use it when relations were already
 * loaded in a batch, e.g. by `UserPresenter`).
 */
export function resolveUserAccess(
  viewerId: string | null,
  target: AccessTarget,
  relation: Pick<UserRelation, 'isBlocked' | 'isFollowing'> | null,
): UserAccess {
  if (viewerId && viewerId === target.id) return 'SELF';
  if (!isPublicStatus(target.status)) return 'UNAVAILABLE';
  if (!viewerId) return target.isPrivate ? 'PRIVATE' : 'ALLOWED';
  if (relation?.isBlocked) return 'BLOCKED';
  if (!target.isPrivate || relation?.isFollowing) return 'ALLOWED';
  return 'PRIVATE';
}

/**
 * Single source of truth for “who may see what”. Read paths MUST combine these builders with
 * `AND: [...]` instead of re-implementing the rules. Documented in docs/architecture/PRIVACY_AND_VISIBILITY.md.
 *
 * The `*Where` builders are synchronous (relation filters, evaluated by PostgreSQL – no stale caches).
 */
@Injectable()
export class VisibilityService {
  constructor(private readonly relationships: RelationshipsService) {}

  videoVisibleWhere(viewerId: string | null): Prisma.VideoWhereInput {
    return videoVisibleWhere(viewerId);
  }

  /** Audience part only (visibility/privacy/follower rules) – for entities whose lifecycle is checked elsewhere. */
  videoAudienceWhere(viewerId: string | null): Prisma.VideoWhereInput {
    return videoAudienceWhere(viewerId);
  }

  /** The owner's own videos (drafts and processing included, REMOVED excluded). */
  videoOwnerWhere(ownerId: string): Prisma.VideoWhereInput {
    return videoOwnerWhere(ownerId);
  }

  projectVisibleWhere(viewerId: string | null): Prisma.ProjectWhereInput {
    return projectVisibleWhere(viewerId);
  }

  storyVisibleWhere(viewerId: string | null, now?: Date): Prisma.StoryWhereInput {
    return storyVisibleWhere(viewerId, now);
  }

  commentVisibleWhere(viewerId: string | null): Prisma.CommentWhereInput {
    return commentVisibleWhere(viewerId);
  }

  userVisibleWhere(viewerId: string | null): Prisma.UserWhereInput {
    return userVisibleWhere(viewerId);
  }

  /** Decides how much of `target` the viewer may see (one query for authenticated viewers). */
  async getUserAccess(viewerId: string | null, target: AccessTarget): Promise<UserAccess> {
    if (!viewerId || viewerId === target.id) return resolveUserAccess(viewerId, target, null);
    return resolveUserAccess(
      viewerId,
      target,
      await this.relationships.getRelation(viewerId, target.id),
    );
  }

  /** Whether the viewer may see the target's videos/projects/follow lists (`ProfileView.canViewContent`). */
  async canViewUserContent(viewerId: string | null, target: AccessTarget): Promise<boolean> {
    const access = await this.getUserAccess(viewerId, target);
    return access === 'SELF' || access === 'ALLOWED';
  }
}
