import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { AuditService } from '../../common/audit';
import { ApiException } from '../../common/errors';
import { adminPageArgs, resolveSort, toAdminPage } from '../../common/pagination';
import { UserMiniPresenter } from '../../common/presenters';
import {
  EnforcementService,
  type Actor,
  type AfterCommit,
  type ClientInfo,
} from './enforcement.service';
import type {
  ActionListQueryDto,
  AddNoteDto,
  CaseListQueryDto,
  ResolveCaseDto,
} from './dto/cases.dto';
import { ModerationViewsService } from './moderation-views.service';

const CASE_SORTS = ['priority', 'createdAt', 'reportsCount'] as const;

type CaseRow = Prisma.ModerationCaseGetPayload<{
  include: { _count: { select: { flags: true } } };
}>;

/** Case queue and workflow (§3.13): list, detail, assign, notes, resolve and the action history. */
@Injectable()
export class CasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly enforcement: EnforcementService,
    private readonly views: ModerationViewsService,
    private readonly users: UserMiniPresenter,
  ) {}

  private async rowViews(rows: CaseRow[]) {
    const [minis, targets] = await Promise.all([
      this.users.byIds(rows.flatMap((c) => [c.targetUserId, c.assigneeId, c.resolvedById])),
      this.views.targets(rows.map((c) => ({ type: c.targetType, id: c.targetId }))),
    ]);
    return rows.map((c) => ({
      id: c.id,
      targetType: c.targetType,
      targetId: c.targetId,
      targetUser: c.targetUserId ? (minis.get(c.targetUserId) ?? null) : null,
      status: c.status,
      priority: c.priority,
      reportsCount: c.reportsCount,
      flagsCount: c._count.flags,
      assignee: c.assigneeId ? (minis.get(c.assigneeId) ?? null) : null,
      resolution: c.resolution,
      resolvedAt: c.resolvedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
      preview: targets.get(`${c.targetType}:${c.targetId}`) ?? null,
      resolutionNote: c.resolutionNote,
      resolvedBy: c.resolvedById ? (minis.get(c.resolvedById) ?? null) : null,
    }));
  }

  async list(query: CaseListQueryDto) {
    const where: Prisma.ModerationCaseWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.targetType ? { targetType: query.targetType } : {}),
      ...(query.assigneeId ? { assigneeId: query.assigneeId } : {}),
      ...(query.priority !== undefined ? { priority: query.priority } : {}),
    };
    const { skip, take, page, pageSize } = adminPageArgs(query);
    const [rows, total] = await Promise.all([
      this.prisma.moderationCase.findMany({
        where,
        skip,
        take,
        include: { _count: { select: { flags: true } } },
        orderBy: resolveSort(query.sort, query.order, CASE_SORTS, 'priority'),
      }),
      this.prisma.moderationCase.count({ where }),
    ]);
    const items = (await this.rowViews(rows)).map(
      ({ resolutionNote: _n, resolvedBy: _r, ...row }) => row,
    );
    return toAdminPage(items, total, page, pageSize);
  }

  async detail(id: string) {
    const row = await this.prisma.moderationCase.findUnique({
      where: { id },
      include: { _count: { select: { flags: true } } },
    });
    if (!row) throw ApiException.notFound('Case not found');
    const [base] = await this.rowViews([row]);
    const [reports, flags, notes, actions] = await Promise.all([
      this.prisma.report.findMany({
        where: { caseId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.autoFlag.findMany({
        where: { caseId: id },
        include: { rule: { select: { id: true, name: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.moderationNote.findMany({
        where: { caseId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.moderationAction.findMany({
        where: { caseId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    const minis = await this.users.byIds([
      ...reports.map((r) => r.reporterId),
      ...notes.map((n) => n.authorId),
      ...actions.flatMap((a) => [a.moderatorId, a.targetUserId]),
    ]);
    return {
      ...base,
      target: base.preview,
      reports: this.views.reports(reports, minis),
      flags: this.views.flags(flags),
      notes: this.views.notes(notes, minis),
      actions: this.views.actions(actions, minis),
    };
  }

  async assign(actor: Actor, id: string, client: ClientInfo) {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockCase(tx, id);
      if (row.status === 'RESOLVED') throw ApiException.conflict('Case is already resolved');
      await tx.moderationCase.update({
        where: { id },
        data: { assigneeId: actor.id, status: 'IN_REVIEW' },
      });
      await this.audit.logWithin(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.moderation_case.assign',
        entityType: 'moderation_case',
        entityId: id,
        metadata: { previousAssigneeId: row.assigneeId },
        ip: client.ip,
        userAgent: client.userAgent,
      });
    });
    return this.detail(id);
  }

  async addNote(actor: Actor, id: string, dto: AddNoteDto, client: ClientInfo) {
    const note = await this.prisma.$transaction(async (tx) => {
      await this.lockCase(tx, id);
      const created = await tx.moderationNote.create({
        data: { caseId: id, authorId: actor.id, body: dto.body },
      });
      await this.audit.logWithin(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.moderation_case.note',
        entityType: 'moderation_case',
        entityId: id,
        metadata: { noteId: created.id },
        ip: client.ip,
        userAgent: client.userAgent,
      });
      return created;
    });
    const minis = await this.users.byIds([actor.id]);
    return this.views.notes([note], minis)[0];
  }

  private async lockCase(tx: Prisma.TransactionClient, id: string) {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id::text AS id FROM moderation_cases WHERE id = ${id}::uuid FOR UPDATE`;
    if (locked.length === 0) throw ApiException.notFound('Case not found');
    return tx.moderationCase.findUniqueOrThrow({ where: { id } });
  }

  /**
   * Closes a case atomically with its consequences (content removal, warning, suspension, ban). The case
   * row is locked, so two moderators cannot resolve it twice; permissions of the chosen consequence are
   * checked by `EnforcementService` (e.g. only ADMIN+ may ban, moderators need `suspendUntil`).
   */
  async resolve(actor: Actor, id: string, dto: ResolveCaseDto, client: ClientInfo) {
    const ctxFor = (caseId: string) => ({ caseId, client });
    await this.enforcement.run(async (tx) => {
      const row = await this.lockCase(tx, id);
      if (row.status === 'RESOLVED') throw ApiException.conflict('Case is already resolved');
      const after: AfterCommit[] = [];
      const userTarget = row.targetType === 'USER';
      const ctx = ctxFor(id);
      const needsUser = ['USER_WARNED', 'USER_SUSPENDED', 'USER_BANNED'].includes(dto.resolution);
      const targetUserId = userTarget ? row.targetId : row.targetUserId;
      if (dto.resolution === 'NO_ACTION' && dto.remove) {
        throw ApiException.badRequest('"remove" cannot be combined with NO_ACTION');
      }
      if ((dto.resolution === 'CONTENT_REMOVED' || dto.remove) && userTarget) {
        throw ApiException.badRequest(
          'A user cannot be removed as content; suspend or ban instead',
        );
      }
      if (needsUser && !targetUserId) {
        throw ApiException.badRequest('This case has no user to act on');
      }
      if (dto.resolution !== 'USER_SUSPENDED' && dto.suspendUntil) {
        throw ApiException.badRequest('"suspendUntil" is only valid for USER_SUSPENDED');
      }

      if (dto.resolution === 'CONTENT_REMOVED' || dto.remove) {
        const applied = await this.enforcement.applyRemoveContent(
          tx,
          actor,
          row.targetType,
          row.targetId,
          { reason: dto.note },
          ctx,
        );
        after.push(...applied.after);
      } else if (!userTarget) {
        await this.enforcement.releaseHold(tx, row.targetType, row.targetId);
      }
      switch (dto.resolution) {
        case 'NO_ACTION':
          after.push(
            ...(
              await this.enforcement.applyDismiss(
                tx,
                actor,
                { type: row.targetType, id: row.targetId, userId: row.targetUserId },
                dto.note,
                ctx,
              )
            ).after,
          );
          break;
        case 'USER_WARNED':
          after.push(
            ...(
              await this.enforcement.applyWarn(tx, actor, targetUserId!, { reason: dto.note }, ctx)
            ).after,
          );
          break;
        case 'USER_SUSPENDED':
          after.push(
            ...(
              await this.enforcement.applySuspend(
                tx,
                actor,
                targetUserId!,
                { reason: dto.note, until: dto.suspendUntil ?? null },
                ctx,
              )
            ).after,
          );
          break;
        case 'USER_BANNED':
          after.push(
            ...(
              await this.enforcement.applyBan(tx, actor, targetUserId!, { reason: dto.note }, ctx)
            ).after,
          );
          break;
        default:
          break;
      }
      await tx.moderationCase.update({
        where: { id },
        data: {
          status: 'RESOLVED',
          resolution: dto.resolution,
          resolutionNote: dto.note,
          resolvedById: actor.id,
          resolvedAt: new Date(),
          activeKey: null,
          assigneeId: row.assigneeId ?? actor.id,
        },
      });
      await this.audit.logWithin(tx, {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.moderation_case.resolve',
        entityType: 'moderation_case',
        entityId: id,
        metadata: {
          resolution: dto.resolution,
          remove: !!dto.remove,
          targetType: row.targetType,
          targetId: row.targetId,
        },
        ip: client.ip,
        userAgent: client.userAgent,
      });
      return { result: undefined, after };
    });
    return this.detail(id);
  }

  async listActions(query: ActionListQueryDto) {
    const where: Prisma.ModerationActionWhereInput = {
      ...(query.action ? { action: query.action } : {}),
      ...(query.moderatorId ? { moderatorId: query.moderatorId } : {}),
      ...(query.targetUserId ? { targetUserId: query.targetUserId } : {}),
    };
    const { skip, take, page, pageSize } = adminPageArgs(query);
    const [rows, total] = await Promise.all([
      this.prisma.moderationAction.findMany({
        where,
        skip,
        take,
        orderBy: resolveSort(query.sort, query.order, ['createdAt'] as const, 'createdAt'),
      }),
      this.prisma.moderationAction.count({ where }),
    ]);
    const minis = await this.users.byIds(rows.flatMap((a) => [a.moderatorId, a.targetUserId]));
    return toAdminPage(this.views.actions(rows, minis), total, page, pageSize);
  }
}
