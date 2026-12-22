import { Injectable } from '@nestjs/common';
import { hasPermission } from '@nova/shared-contracts';
import { ErrorCode, type Permission } from '@nova/shared-contracts';
import {
  ModerationActionType,
  Prisma,
  ReportTargetType,
  UserRole,
  UserStatus,
} from '../../generated/prisma/client';
import { PrismaService, type PrismaExecutor } from '../../database';
import { AuditService } from '../../common/audit';
import { AccountStateService } from '../../common/auth';
import { RealtimeService } from '../../common/realtime';
import { ApiException } from '../../common/errors';
import { SessionService } from '../auth/session.service';
import { ROLE_RANK } from './moderation.constants';
import { UserNoticeService, type NoticeKind } from './user-notice.service';

export interface Actor {
  id: string;
  role: UserRole;
}
export interface ClientInfo {
  ip?: string | null;
  userAgent?: string | null;
}
export type AfterCommit = () => Promise<void>;
export interface Applied {
  actionId: string;
  after: AfterCommit[];
}
export interface ActionContext {
  caseId?: string | null;
  client?: ClientInfo;
}

const NOTICE_FOR: Record<string, NoticeKind> = {
  REMOVE_CONTENT: 'CONTENT_REMOVED',
  RESTORE_CONTENT: 'CONTENT_RESTORED',
  WARN_USER: 'WARNED',
  SUSPEND_USER: 'SUSPENDED',
  RESTRICT_USER: 'RESTRICTED',
  BAN_USER: 'BANNED',
  RESTORE_USER: 'RESTORED',
  REVOKE_VERIFICATION: 'VERIFICATION_REVOKED',
};

/**
 * The only place that changes the state of users and moderated content on behalf of staff. Every
 * `apply*` method runs inside the caller's transaction and writes the immutable `ModerationAction` plus the
 * audit row atomically; it returns *after-commit* hooks (invalidate the cached account state, revoke
 * sessions, notify the user) that the caller runs once the transaction has committed. The public
 * `run()` helper does both for single operations.
 *
 * Rules enforced here (and nowhere else):
 *  - nobody acts on themselves; staff targets must be strictly outranked (`ROLE_RANK`);
 *  - a MODERATOR may only suspend with a future `until`; banning and un-banning need `users:ban`;
 *  - role changes are SUPER_ADMIN-only and the last SUPER_ADMIN can never be demoted;
 *  - invalid state transitions answer `409`.
 */
@Injectable()
export class EnforcementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accountState: AccountStateService,
    private readonly sessions: SessionService,
    private readonly notices: UserNoticeService,
    private readonly realtime: RealtimeService,
  ) {}

  /** Runs one or more `apply*` calls atomically, then their after-commit hooks. */
  async run<T>(
    work: (tx: Prisma.TransactionClient) => Promise<{ result: T; after: AfterCommit[] }>,
  ) {
    const { result, after } = await this.prisma.$transaction((tx) => work(tx), {
      timeout: 15_000,
    });
    for (const hook of after) {
      try {
        await hook();
      } catch {
        // hooks are best effort; the state change itself is committed
      }
    }
    return result;
  }

  private can(actor: Actor, permission: Permission): boolean {
    return hasPermission(actor.role, permission);
  }

  private requirePermission(actor: Actor, permission: Permission): void {
    if (!this.can(actor, permission)) {
      throw ApiException.forbidden(
        'Your role does not allow this action',
        ErrorCode.INSUFFICIENT_PERMISSIONS,
      );
    }
  }

  private async loadTargetUser(tx: PrismaExecutor, actor: Actor, userId: string) {
    const target = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, status: true, isVerified: true },
    });
    if (!target || target.status === UserStatus.DELETED)
      throw ApiException.notFound('User not found');
    if (target.id === actor.id) {
      throw ApiException.badRequest(
        'You cannot act on your own account',
        ErrorCode.CANNOT_TARGET_SELF,
      );
    }
    if (target.role !== UserRole.USER && ROLE_RANK[target.role] >= ROLE_RANK[actor.role]) {
      throw ApiException.forbidden(
        'You cannot act on an account with an equal or higher role',
        ErrorCode.INSUFFICIENT_PERMISSIONS,
      );
    }
    return target;
  }

  private async record(
    tx: PrismaExecutor,
    actor: Actor,
    ctx: ActionContext,
    input: {
      action: ModerationActionType;
      auditAction: string;
      targetType: ReportTargetType | null;
      targetId: string | null;
      targetUserId: string | null;
      reason?: string | null;
      metadata?: Record<string, unknown>;
    },
  ): Promise<string> {
    const metadata = (input.metadata ?? {}) as Prisma.InputJsonValue;
    const action = await tx.moderationAction.create({
      data: {
        caseId: ctx.caseId ?? null,
        moderatorId: actor.id,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        targetUserId: input.targetUserId,
        reason: input.reason ?? null,
        metadata,
      },
      select: { id: true },
    });
    await this.audit.logWithin(tx, {
      actorId: actor.id,
      actorRole: actor.role,
      action: input.auditAction,
      entityType: input.targetType ? input.targetType.toLowerCase() : 'user',
      entityId: input.targetId ?? input.targetUserId,
      metadata: {
        actionId: action.id,
        caseId: ctx.caseId ?? null,
        targetUserId: input.targetUserId,
        reason: input.reason ?? null,
        ...(input.metadata ?? {}),
      },
      ip: ctx.client?.ip,
      userAgent: ctx.client?.userAgent,
    });
    return action.id;
  }

  private notice(
    actionType: ModerationActionType,
    actionId: string,
    userId: string,
    extra: {
      reason?: string | null;
      until?: Date | null;
      entityType?: string;
      entityId?: string;
    } = {},
  ): AfterCommit {
    const kind = NOTICE_FOR[actionType];
    return () =>
      this.notices.send({
        userId,
        kind,
        actionId,
        reason: extra.reason,
        until: extra.until,
        entityType: extra.entityType,
        entityId: extra.entityId,
      });
  }

  private sessionsHook(userId: string): AfterCommit[] {
    return [
      () => this.sessions.revokeAllForUser(userId).then(() => undefined),
      () => this.accountState.invalidate(userId),
      async () => this.realtime.disconnectUser(userId),
    ];
  }

  // ─────────────────────────── users ───────────────────────────

  async applySuspend(
    tx: PrismaExecutor,
    actor: Actor,
    userId: string,
    input: { reason: string; until?: Date | null },
    ctx: ActionContext = {},
  ): Promise<Applied> {
    this.requirePermission(actor, 'users:suspend');
    const until = input.until ?? null;
    if (until && until.getTime() <= Date.now()) {
      throw ApiException.badRequest('"until" must be in the future');
    }
    if (!until && !this.can(actor, 'users:ban')) {
      throw ApiException.forbidden(
        'Moderators may only suspend for a limited time ("until" is required)',
        ErrorCode.INSUFFICIENT_PERMISSIONS,
      );
    }
    const target = await this.loadTargetUser(tx, actor, userId);
    if (target.status === UserStatus.BANNED) throw ApiException.conflict('User is banned');
    await tx.user.update({
      where: { id: userId },
      data: { status: UserStatus.SUSPENDED, statusReason: input.reason, suspendedUntil: until },
    });
    const actionId = await this.record(tx, actor, ctx, {
      action: 'SUSPEND_USER',
      auditAction: 'admin.user.suspend',
      targetType: 'USER',
      targetId: userId,
      targetUserId: userId,
      reason: input.reason,
      metadata: { until: until?.toISOString() ?? null, previousStatus: target.status },
    });
    return {
      actionId,
      after: [
        ...this.sessionsHook(userId),
        this.notice('SUSPEND_USER', actionId, userId, { reason: input.reason, until }),
      ],
    };
  }

  /** Signs the user out everywhere (incident response); no state change, no sanction record. */
  async applyRevokeSessions(
    tx: PrismaExecutor,
    actor: Actor,
    userId: string,
    ctx: ActionContext = {},
  ): Promise<Applied> {
    this.requirePermission(actor, 'users:suspend');
    const target = await this.loadTargetUser(tx, actor, userId);
    await this.audit.logWithin(tx, {
      actorId: actor.id,
      actorRole: actor.role,
      action: 'admin.user.revoke_sessions',
      entityType: 'user',
      entityId: userId,
      metadata: { targetStatus: target.status },
      ip: ctx.client?.ip,
      userAgent: ctx.client?.userAgent,
    });
    return { actionId: '', after: this.sessionsHook(userId) };
  }

  async applyRestrict(
    tx: PrismaExecutor,
    actor: Actor,
    userId: string,
    input: { reason: string },
    ctx: ActionContext = {},
  ): Promise<Applied> {
    this.requirePermission(actor, 'users:suspend');
    const target = await this.loadTargetUser(tx, actor, userId);
    if (target.status !== UserStatus.ACTIVE && target.status !== UserStatus.PENDING_VERIFICATION) {
      throw ApiException.conflict('Only active accounts can be restricted');
    }
    await tx.user.update({
      where: { id: userId },
      data: { status: UserStatus.RESTRICTED, statusReason: input.reason, suspendedUntil: null },
    });
    const actionId = await this.record(tx, actor, ctx, {
      action: 'RESTRICT_USER',
      auditAction: 'admin.user.restrict',
      targetType: 'USER',
      targetId: userId,
      targetUserId: userId,
      reason: input.reason,
      metadata: { previousStatus: target.status },
    });
    return {
      actionId,
      // read-only mode takes effect immediately; existing sessions stay valid (they can still read)
      after: [
        () => this.accountState.invalidate(userId),
        this.notice('RESTRICT_USER', actionId, userId, { reason: input.reason }),
      ],
    };
  }

  async applyBan(
    tx: PrismaExecutor,
    actor: Actor,
    userId: string,
    input: { reason: string },
    ctx: ActionContext = {},
  ): Promise<Applied> {
    this.requirePermission(actor, 'users:ban');
    const target = await this.loadTargetUser(tx, actor, userId);
    if (target.status === UserStatus.BANNED) throw ApiException.conflict('User is already banned');
    await tx.user.update({
      where: { id: userId },
      data: { status: UserStatus.BANNED, statusReason: input.reason, suspendedUntil: null },
    });
    const actionId = await this.record(tx, actor, ctx, {
      action: 'BAN_USER',
      auditAction: 'admin.user.ban',
      targetType: 'USER',
      targetId: userId,
      targetUserId: userId,
      reason: input.reason,
      metadata: { previousStatus: target.status },
    });
    return {
      actionId,
      after: [
        ...this.sessionsHook(userId),
        this.notice('BAN_USER', actionId, userId, { reason: input.reason }),
      ],
    };
  }

  async applyRestoreUser(
    tx: PrismaExecutor,
    actor: Actor,
    userId: string,
    input: { reason?: string | null },
    ctx: ActionContext = {},
  ): Promise<Applied> {
    this.requirePermission(actor, 'users:suspend');
    const target = await this.loadTargetUser(tx, actor, userId);
    if (
      target.status !== UserStatus.SUSPENDED &&
      target.status !== UserStatus.BANNED &&
      target.status !== UserStatus.RESTRICTED
    ) {
      throw ApiException.conflict('User is not suspended, banned or restricted');
    }
    if (target.status === UserStatus.BANNED) this.requirePermission(actor, 'users:ban');
    await tx.user.update({
      where: { id: userId },
      data: { status: UserStatus.ACTIVE, statusReason: null, suspendedUntil: null },
    });
    const actionId = await this.record(tx, actor, ctx, {
      action: 'RESTORE_USER',
      auditAction: 'admin.user.restore',
      targetType: 'USER',
      targetId: userId,
      targetUserId: userId,
      reason: input.reason ?? null,
      metadata: { previousStatus: target.status },
    });
    return {
      actionId,
      after: [
        () => this.accountState.invalidate(userId),
        this.notice('RESTORE_USER', actionId, userId, { reason: input.reason }),
      ],
    };
  }

  async applyWarn(
    tx: PrismaExecutor,
    actor: Actor,
    userId: string,
    input: { reason: string },
    ctx: ActionContext = {},
  ): Promise<Applied> {
    this.requirePermission(actor, 'moderation:review');
    await this.loadTargetUser(tx, actor, userId);
    const actionId = await this.record(tx, actor, ctx, {
      action: 'WARN_USER',
      auditAction: 'admin.user.warn',
      targetType: 'USER',
      targetId: userId,
      targetUserId: userId,
      reason: input.reason,
    });
    return {
      actionId,
      after: [this.notice('WARN_USER', actionId, userId, { reason: input.reason })],
    };
  }

  async applyRoleChange(
    tx: PrismaExecutor,
    actor: Actor,
    userId: string,
    role: UserRole,
    ctx: ActionContext = {},
  ): Promise<Applied> {
    this.requirePermission(actor, 'users:role');
    const target = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, status: true },
    });
    if (!target || target.status === UserStatus.DELETED)
      throw ApiException.notFound('User not found');
    if (target.role === role) throw ApiException.conflict('User already has this role');
    if (target.role === UserRole.SUPER_ADMIN) {
      // lock every super admin row so two concurrent demotions cannot both succeed
      const admins = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id::text AS id FROM users WHERE role = 'SUPER_ADMIN' AND status <> 'DELETED' FOR UPDATE`;
      if (admins.length <= 1) {
        throw ApiException.conflict(
          'The last SUPER_ADMIN cannot be demoted',
          ErrorCode.LAST_SUPER_ADMIN,
        );
      }
    }
    await tx.user.update({ where: { id: userId }, data: { role } });
    const actionId = await this.record(tx, actor, ctx, {
      action: 'CHANGE_ROLE',
      auditAction: 'admin.user.role',
      targetType: 'USER',
      targetId: userId,
      targetUserId: userId,
      metadata: { from: target.role, to: role },
    });
    return {
      actionId,
      // the role is part of the cached account state; sessions must pick the new role up immediately
      after: [
        () => this.accountState.invalidate(userId),
        () => this.sessions.revokeAllForUser(userId).then(() => undefined),
        async () => this.realtime.disconnectUser(userId),
      ],
    };
  }

  async applyVerification(
    tx: PrismaExecutor,
    actor: Actor,
    userId: string,
    verified: boolean,
    ctx: ActionContext = {},
    opts: { idempotent?: boolean; metadata?: Record<string, unknown> } = {},
  ): Promise<Applied> {
    this.requirePermission(actor, 'verification:review');
    const target = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, status: true, isVerified: true },
    });
    if (!target || target.status === UserStatus.DELETED)
      throw ApiException.notFound('User not found');
    if (target.isVerified === verified && !opts.idempotent) {
      throw ApiException.conflict(verified ? 'User is already verified' : 'User is not verified');
    }
    if (target.isVerified !== verified) {
      await tx.user.update({
        where: { id: userId },
        data: { isVerified: verified, verifiedAt: verified ? new Date() : null },
      });
    }
    if (!verified) {
      // Losing the badge also drops creator / business status (it was granted by the same verification).
      await tx.user.update({ where: { id: userId }, data: { accountType: 'PERSONAL' } });
      await tx.verificationRequest.updateMany({
        where: { userId, status: 'APPROVED' },
        data: { status: 'REVOKED', reviewerId: actor.id, reviewedAt: new Date() },
      });
    }
    const actionType: ModerationActionType = verified ? 'VERIFY_USER' : 'REVOKE_VERIFICATION';
    const actionId = await this.record(tx, actor, ctx, {
      action: actionType,
      auditAction: verified ? 'admin.user.verify' : 'admin.user.revoke_verification',
      targetType: 'USER',
      targetId: userId,
      targetUserId: userId,
      metadata: opts.metadata,
    });
    return {
      actionId,
      after: [
        verified
          ? () => this.notices.send({ userId, kind: 'VERIFIED', actionId, mail: false })
          : this.notice('REVOKE_VERIFICATION', actionId, userId),
      ],
    };
  }

  // ─────────────────────────── content ───────────────────────────

  /** Owner of a piece of content (`null` when it does not exist). */
  async contentOwner(
    tx: PrismaExecutor,
    type: ReportTargetType,
    id: string,
  ): Promise<string | null> {
    switch (type) {
      case 'USER':
        return (await tx.user.findUnique({ where: { id }, select: { id: true } }))?.id ?? null;
      case 'VIDEO':
        return (
          (await tx.video.findUnique({ where: { id }, select: { authorId: true } }))?.authorId ??
          null
        );
      case 'COMMENT':
        return (
          (await tx.comment.findUnique({ where: { id }, select: { authorId: true } }))?.authorId ??
          null
        );
      case 'PROJECT':
        return (
          (await tx.project.findUnique({ where: { id }, select: { ownerId: true } }))?.ownerId ??
          null
        );
      case 'STORY':
        return (
          (await tx.story.findUnique({ where: { id }, select: { authorId: true } }))?.authorId ??
          null
        );
    }
  }

  async applyRemoveContent(
    tx: PrismaExecutor,
    actor: Actor,
    type: ReportTargetType,
    id: string,
    input: { reason: string },
    ctx: ActionContext = {},
  ): Promise<Applied> {
    this.requirePermission(actor, 'content:remove');
    const ownerId = await this.setContentStatus(tx, type, id, 'REMOVED', input.reason);
    const actionId = await this.record(tx, actor, ctx, {
      action: 'REMOVE_CONTENT',
      auditAction: `admin.${type.toLowerCase()}.remove`,
      targetType: type,
      targetId: id,
      targetUserId: ownerId,
      reason: input.reason,
    });
    return {
      actionId,
      after: ownerId
        ? [
            this.notice('REMOVE_CONTENT', actionId, ownerId, {
              reason: input.reason,
              entityType: type.toLowerCase(),
              entityId: id,
            }),
          ]
        : [],
    };
  }

  async applyRestoreContent(
    tx: PrismaExecutor,
    actor: Actor,
    type: ReportTargetType,
    id: string,
    input: { reason?: string | null } = {},
    ctx: ActionContext = {},
  ): Promise<Applied> {
    this.requirePermission(actor, 'content:remove');
    const ownerId = await this.setContentStatus(tx, type, id, 'ACTIVE', null);
    const actionId = await this.record(tx, actor, ctx, {
      action: 'RESTORE_CONTENT',
      auditAction: `admin.${type.toLowerCase()}.restore`,
      targetType: type,
      targetId: id,
      targetUserId: ownerId,
      reason: input.reason ?? null,
    });
    return {
      actionId,
      after: ownerId
        ? [
            this.notice('RESTORE_CONTENT', actionId, ownerId, {
              entityType: type.toLowerCase(),
              entityId: id,
            }),
          ]
        : [],
    };
  }

  /**
   * Moves content between `ACTIVE`/`PENDING_REVIEW` and `REMOVED`, keeping the denormalised counters
   * consistent: `Video.commentsCount` and `Comment.repliesCount` (live comments), and for videos
   * `Profile.videosCount` (published) and `Hashtag.videosCount` – a removed video is not counted until it is
   * restored. `likesReceived` ignores moderation. Idempotent: repeating a transition changes nothing.
   * Returns the content owner.
   */
  private async setContentStatus(
    tx: PrismaExecutor,
    type: ReportTargetType,
    id: string,
    status: 'REMOVED' | 'ACTIVE',
    reason: string | null,
  ): Promise<string> {
    const data = { moderationStatus: status } as const;
    const removing = status === 'REMOVED';
    switch (type) {
      case 'VIDEO': {
        const video = await tx.video.findUnique({
          where: { id },
          select: { authorId: true, moderationStatus: true, deletedAt: true, publishedAt: true },
        });
        if (!video) throw ApiException.notFound('Video not found');
        await tx.video.update({ where: { id }, data: { ...data, moderationReason: reason } });
        if (!video.deletedAt && (video.moderationStatus === 'REMOVED') !== removing) {
          const delta = removing ? -1 : 1;
          if (video.publishedAt) {
            await tx.$executeRaw`UPDATE profiles SET "videosCount" = GREATEST("videosCount" + ${delta}, 0) WHERE "userId" = ${video.authorId}::uuid`;
          }
          await tx.$executeRaw`UPDATE hashtags SET "videosCount" = GREATEST("videosCount" + ${delta}, 0)
            WHERE id IN (SELECT "hashtagId" FROM video_hashtags WHERE "videoId" = ${id}::uuid)`;
        }
        return video.authorId;
      }
      case 'COMMENT': {
        const comment = await tx.comment.findUnique({
          where: { id },
          select: {
            authorId: true,
            videoId: true,
            parentId: true,
            moderationStatus: true,
            deletedAt: true,
          },
        });
        if (!comment) throw ApiException.notFound('Comment not found');
        const wasRemoved = comment.moderationStatus === 'REMOVED';
        await tx.comment.update({ where: { id }, data });
        if (!comment.deletedAt && wasRemoved !== removing) {
          const delta = removing ? -1 : 1;
          await tx.$executeRaw`UPDATE videos SET "commentsCount" = GREATEST("commentsCount" + ${delta}, 0) WHERE id = ${comment.videoId}::uuid`;
          if (comment.parentId) {
            await tx.$executeRaw`UPDATE comments SET "repliesCount" = GREATEST("repliesCount" + ${delta}, 0) WHERE id = ${comment.parentId}::uuid`;
          }
        }
        return comment.authorId;
      }
      case 'PROJECT': {
        const project = await tx.project.findUnique({ where: { id }, select: { ownerId: true } });
        if (!project) throw ApiException.notFound('Project not found');
        await tx.project.update({ where: { id }, data });
        return project.ownerId;
      }
      case 'STORY': {
        const story = await tx.story.findUnique({ where: { id }, select: { authorId: true } });
        if (!story) throw ApiException.notFound('Story not found');
        await tx.story.update({ where: { id }, data });
        return story.authorId;
      }
      default:
        throw ApiException.badRequest(
          'Users are not removed as content; suspend or ban them instead',
        );
    }
  }

  /** Puts content on hold (`PENDING_REVIEW`) – used by the screening hook, no action row. */
  async hold(tx: PrismaExecutor, type: ReportTargetType, id: string): Promise<void> {
    const where = { id, moderationStatus: 'ACTIVE' as const };
    const data = { moderationStatus: 'PENDING_REVIEW' as const };
    if (type === 'VIDEO') await tx.video.updateMany({ where, data });
    else if (type === 'COMMENT') await tx.comment.updateMany({ where, data });
    else if (type === 'PROJECT') await tx.project.updateMany({ where, data });
    else if (type === 'STORY') await tx.story.updateMany({ where, data });
  }

  /** Releases a hold (`PENDING_REVIEW` → `ACTIVE`) when a case closes without removal. */
  async releaseHold(tx: PrismaExecutor, type: ReportTargetType, id: string): Promise<void> {
    const where = { id, moderationStatus: 'PENDING_REVIEW' as const };
    const data = { moderationStatus: 'ACTIVE' as const };
    if (type === 'VIDEO') await tx.video.updateMany({ where, data });
    else if (type === 'COMMENT') await tx.comment.updateMany({ where, data });
    else if (type === 'PROJECT') await tx.project.updateMany({ where, data });
    else if (type === 'STORY') await tx.story.updateMany({ where, data });
  }

  /** Records a dismissal (case closed without action). */
  async applyDismiss(
    tx: PrismaExecutor,
    actor: Actor,
    target: { type: ReportTargetType; id: string; userId: string | null },
    reason: string,
    ctx: ActionContext,
  ): Promise<Applied> {
    this.requirePermission(actor, 'moderation:review');
    const actionId = await this.record(tx, actor, ctx, {
      action: 'DISMISS_CASE',
      auditAction: 'admin.moderation_case.dismiss',
      targetType: target.type,
      targetId: target.id,
      targetUserId: target.userId,
      reason,
    });
    return { actionId, after: [] };
  }

  /** Records the outcome of an appeal review. */
  async recordAppealDecision(
    tx: PrismaExecutor,
    actor: Actor,
    input: {
      caseId: string | null;
      userId: string;
      reason: string;
      metadata: Record<string, unknown>;
    },
    client?: ClientInfo,
  ): Promise<string> {
    return this.record(
      tx,
      actor,
      { caseId: input.caseId, client },
      {
        action: 'APPEAL_DECISION',
        auditAction: 'admin.appeal.resolve',
        targetType: 'USER',
        targetId: input.userId,
        targetUserId: input.userId,
        reason: input.reason,
        metadata: input.metadata,
      },
    );
  }
}
