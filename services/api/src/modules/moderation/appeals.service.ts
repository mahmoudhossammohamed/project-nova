import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@nova/shared-contracts';
import { Prisma, UserStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { ApiException } from '../../common/errors';
import {
  adminPageArgs,
  keysetQuery,
  resolveSort,
  toAdminPage,
  toCursorPage,
  type CursorPageQueryDto,
} from '../../common/pagination';
import { UserMiniPresenter } from '../../common/presenters';
import {
  EnforcementService,
  type Actor,
  type AfterCommit,
  type ClientInfo,
} from './enforcement.service';
import type { AppealListQueryDto, CreateAppealDto, ResolveAppealDto } from './dto/cases.dto';
import {
  APPEAL_WINDOW_DAYS,
  APPEALABLE_ACTIONS,
  USER_VISIBLE_ACTIONS,
} from './moderation.constants';
import { ModerationViewsService } from './moderation-views.service';
import { UserNoticeService } from './user-notice.service';

const appealable = (action: { action: string; createdAt: Date }) =>
  (APPEALABLE_ACTIONS as readonly string[]).includes(action.action) &&
  Date.now() - action.createdAt.getTime() <= APPEAL_WINDOW_DAYS * 24 * 3600 * 1000;

/**
 * User-facing view of moderation decisions (`/me/moderation`), appeals (`/me/appeals`) and the staff review
 * (`/admin/moderation/appeals`). An appeal is reviewed by someone other than the moderator who took the
 * decision whenever another eligible reviewer exists (ADR 0006); the reviewer is never the appellant.
 */
@Injectable()
export class AppealsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly enforcement: EnforcementService,
    private readonly views: ModerationViewsService,
    private readonly users: UserMiniPresenter,
    private readonly notices: UserNoticeService,
  ) {}

  // ───────────────────────────── user side ─────────────────────────────

  private appealView(a: {
    id: string;
    status: string;
    message: string;
    reviewNote: string | null;
    createdAt: Date;
    resolvedAt: Date | null;
  }) {
    return {
      id: a.id,
      status: a.status,
      message: a.message,
      reviewNote: a.reviewNote,
      createdAt: a.createdAt.toISOString(),
      resolvedAt: a.resolvedAt?.toISOString() ?? null,
    };
  }

  /** Decisions taken against the caller or their content, newest first. */
  async listDecisions(userId: string, query: CursorPageQueryDto) {
    const q = keysetQuery<
      Prisma.ModerationActionWhereInput,
      Prisma.ModerationActionOrderByWithRelationInput
    >({
      cursor: query.cursor,
      limit: query.limit,
    });
    const rows = await this.prisma.moderationAction.findMany({
      where: {
        AND: [{ targetUserId: userId, action: { in: [...USER_VISIBLE_ACTIONS] } }, q.where],
      },
      orderBy: q.orderBy,
      take: q.take,
      include: { appeals: { where: { userId }, take: 1 } },
    });
    return toCursorPage(
      rows,
      q,
      (r) => ({ time: r.createdAt, id: r.id }),
      (r) => ({
        id: r.id,
        action: r.action,
        reason: r.reason,
        targetType: r.targetType,
        targetId: r.targetId,
        createdAt: r.createdAt.toISOString(),
        appealable: appealable(r) && r.appeals.length === 0,
        appeal: r.appeals[0] ? this.appealView(r.appeals[0]) : null,
      }),
    );
  }

  async create(userId: string, dto: CreateAppealDto) {
    const action = await this.prisma.moderationAction.findFirst({
      where: { id: dto.actionId, targetUserId: userId },
    });
    if (!action) throw ApiException.notFound('Decision not found');
    if (!appealable(action)) {
      throw ApiException.conflict('This decision can no longer be appealed');
    }
    try {
      const appeal = await this.prisma.appeal.create({
        data: { userId, actionId: action.id, caseId: action.caseId, message: dto.message },
      });
      return this.appealView(appeal);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw ApiException.conflict('You already appealed this decision');
      }
      throw err;
    }
  }

  async listMine(userId: string, query: CursorPageQueryDto) {
    const q = keysetQuery<Prisma.AppealWhereInput, Prisma.AppealOrderByWithRelationInput>({
      cursor: query.cursor,
      limit: query.limit,
    });
    const rows = await this.prisma.appeal.findMany({
      where: { AND: [{ userId }, q.where] },
      orderBy: q.orderBy,
      take: q.take,
      include: {
        action: {
          select: { id: true, action: true, reason: true, targetType: true, targetId: true },
        },
      },
    });
    return toCursorPage(
      rows,
      q,
      (r) => ({ time: r.createdAt, id: r.id }),
      (r) => ({ ...this.appealView(r), actionId: r.actionId, action: r.action }),
    );
  }

  // ───────────────────────────── staff side ─────────────────────────────

  async list(query: AppealListQueryDto) {
    const where: Prisma.AppealWhereInput = query.status ? { status: query.status } : {};
    const { skip, take, page, pageSize } = adminPageArgs(query);
    const [rows, total] = await Promise.all([
      this.prisma.appeal.findMany({
        where,
        skip,
        take,
        include: { action: true },
        orderBy: resolveSort(query.sort, query.order, ['createdAt'] as const, 'createdAt'),
      }),
      this.prisma.appeal.count({ where }),
    ]);
    return toAdminPage(await this.toViews(rows), total, page, pageSize);
  }

  private async toViews(rows: Array<Prisma.AppealGetPayload<{ include: { action: true } }>>) {
    const minis = await this.users.byIds(
      rows.flatMap((a) => [a.userId, a.reviewerId, a.action.moderatorId, a.action.targetUserId]),
    );
    const actions = this.views.actions(
      rows.map((a) => a.action),
      minis,
    );
    return rows.map((a, i) => ({
      id: a.id,
      user: minis.get(a.userId) ?? this.views.unknownUser(a.userId),
      action: actions[i],
      message: a.message,
      status: a.status,
      reviewer: a.reviewerId ? (minis.get(a.reviewerId) ?? null) : null,
      reviewNote: a.reviewNote,
      createdAt: a.createdAt.toISOString(),
      resolvedAt: a.resolvedAt?.toISOString() ?? null,
    }));
  }

  async resolve(actor: Actor, id: string, dto: ResolveAppealDto, client: ClientInfo) {
    await this.enforcement.run(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id::text AS id FROM appeals WHERE id = ${id}::uuid FOR UPDATE`;
      if (locked.length === 0) throw ApiException.notFound('Appeal not found');
      const appeal = await tx.appeal.findUniqueOrThrow({
        where: { id },
        include: { action: true },
      });
      if (appeal.status !== 'PENDING') throw ApiException.conflict('Appeal is already resolved');
      if (appeal.userId === actor.id) {
        throw ApiException.forbidden(
          'You cannot review your own appeal',
          ErrorCode.INSUFFICIENT_PERMISSIONS,
        );
      }
      let sameReviewer = false;
      if (appeal.action.moderatorId === actor.id) {
        const others = await tx.user.count({
          where: {
            id: { notIn: [actor.id, appeal.userId] },
            role: { in: ['MODERATOR', 'ADMIN', 'SUPER_ADMIN'] },
            status: UserStatus.ACTIVE,
          },
        });
        if (others > 0) {
          throw ApiException.forbidden(
            'An appeal must be reviewed by a different moderator than the one who took the decision',
            ErrorCode.INSUFFICIENT_PERMISSIONS,
          );
        }
        sameReviewer = true;
      }
      const after: AfterCommit[] = [];
      const ctx = { caseId: appeal.caseId, client };
      if (dto.status === 'OVERTURNED') {
        const { action } = appeal;
        if (action.action === 'REMOVE_CONTENT' && action.targetType && action.targetId) {
          after.push(
            ...(
              await this.enforcement.applyRestoreContent(
                tx,
                actor,
                action.targetType,
                action.targetId,
                { reason: dto.note },
                ctx,
              )
            ).after,
          );
        } else if (
          action.action === 'SUSPEND_USER' ||
          action.action === 'BAN_USER' ||
          action.action === 'RESTRICT_USER'
        ) {
          const user = await tx.user.findUnique({
            where: { id: appeal.userId },
            select: { status: true },
          });
          const expected =
            action.action === 'BAN_USER'
              ? UserStatus.BANNED
              : action.action === 'RESTRICT_USER'
                ? UserStatus.RESTRICTED
                : UserStatus.SUSPENDED;
          if (user?.status === expected) {
            after.push(
              ...(
                await this.enforcement.applyRestoreUser(
                  tx,
                  actor,
                  appeal.userId,
                  { reason: dto.note },
                  ctx,
                )
              ).after,
            );
          }
        }
      }
      await this.enforcement.recordAppealDecision(
        tx,
        actor,
        {
          caseId: appeal.caseId,
          userId: appeal.userId,
          reason: dto.note,
          metadata: {
            appealId: id,
            status: dto.status,
            originalActionId: appeal.actionId,
            originalModeratorId: appeal.action.moderatorId,
            sameReviewer,
          },
        },
        client,
      );
      await tx.appeal.update({
        where: { id },
        data: {
          status: dto.status,
          reviewerId: actor.id,
          reviewNote: dto.note,
          resolvedAt: new Date(),
        },
      });
      after.push(() =>
        this.notices.send({
          userId: appeal.userId,
          kind: dto.status === 'UPHELD' ? 'APPEAL_UPHELD' : 'APPEAL_OVERTURNED',
          reason: dto.note,
          entityType: 'appeal',
          entityId: id,
        }),
      );
      return { result: undefined, after };
    });
    const row = await this.prisma.appeal.findUniqueOrThrow({
      where: { id },
      include: { action: true },
    });
    return (await this.toViews([row]))[0];
  }
}
