import { Injectable } from '@nestjs/common';
import { Prisma, ReportTargetType } from '../../generated/prisma/client';
import { type PrismaExecutor } from '../../database';
import { computeCasePriority } from './case-priority';

/** Case bookkeeping shared by report intake and automated screening. */
@Injectable()
export class CaseCoreService {
  static activeKey(type: ReportTargetType, id: string): string {
    return `${type}:${id}`;
  }

  /**
   * Returns the single open case of a target, creating it when none exists. `activeKey` is unique and only
   * set while a case is open, so concurrent callers can never produce two open cases (atomic upsert).
   */
  async ensureOpenCase(
    tx: Prisma.TransactionClient,
    type: ReportTargetType,
    id: string,
    targetUserId: string | null,
  ) {
    const activeKey = CaseCoreService.activeKey(type, id);
    return tx.moderationCase.upsert({
      where: { activeKey },
      create: { targetType: type, targetId: id, targetUserId, activeKey, status: 'OPEN' },
      update: {},
    });
  }

  /** Locks the case row; `false` when it was resolved in the meantime (caller retries). */
  async lockOpen(tx: Prisma.TransactionClient, caseId: string): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT status::text AS status FROM moderation_cases WHERE id = ${caseId}::uuid FOR UPDATE`;
    return rows.length === 1 && rows[0].status !== 'RESOLVED';
  }

  /** Recomputes `reportsCount` and `priority` from the case's reports and rule flags. */
  async refreshPriority(
    tx: PrismaExecutor,
    caseId: string,
  ): Promise<{ reportsCount: number; priority: number }> {
    const [reportsCount, reasons, flags] = await Promise.all([
      tx.report.count({ where: { caseId } }),
      tx.report.findMany({ where: { caseId }, select: { reason: true }, distinct: ['reason'] }),
      tx.autoFlag.findMany({ where: { caseId }, select: { rule: { select: { severity: true } } } }),
    ]);
    const priority = computeCasePriority({
      reportsCount,
      reasons: reasons.map((r) => r.reason),
      maxFlagSeverity: Math.max(0, ...flags.map((f) => f.rule?.severity ?? 3)),
    });
    await tx.moderationCase.update({ where: { id: caseId }, data: { reportsCount, priority } });
    return { reportsCount, priority };
  }
}
