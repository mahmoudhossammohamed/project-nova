import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode } from '@nova/shared-contracts';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { ApiException } from '../../common/errors';
import type { ReportsPort, ReportSubmission } from '../../common/ports';
import { CaseCoreService } from './case-core.service';
import { EventsService } from '../events/events.service';
import { EnforcementService } from './enforcement.service';
import {
  COPYRIGHT_INTAKE_PROVIDER,
  type CopyrightIntakeProvider,
} from './providers/moderation-providers';

const MAX_ATTEMPTS = 3;

/**
 * Implementation of `ReportsPort`: the feature modules (videos, comments, social, projects, stories)
 * validate that the reporter may see the target and call this to file the report. Guarantees:
 *  - one `Report` per reporter and target (`409 ALREADY_REPORTED`), never against oneself (`400 CANNOT_TARGET_SELF`);
 *  - one open `ModerationCase` per target; `reportsCount` and `priority` are recomputed atomically.
 */
@Injectable()
export class ReportsService implements ReportsPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: CaseCoreService,
    private readonly enforcement: EnforcementService,
    @Inject(COPYRIGHT_INTAKE_PROVIDER) private readonly copyright: CopyrightIntakeProvider,
    private readonly events: EventsService,
  ) {}

  async submit(input: ReportSubmission): Promise<{ id: string }> {
    const ownerId = await this.enforcement.contentOwner(
      this.prisma,
      input.targetType,
      input.targetId,
    );
    if (!ownerId) throw ApiException.notFound('Report target not found');
    if (ownerId === input.reporterId) {
      throw ApiException.badRequest(
        'You cannot report yourself or your own content',
        ErrorCode.CANNOT_TARGET_SELF,
      );
    }
    const targetUserId = ownerId;
    const alreadyReported = () =>
      ApiException.conflict('You already reported this', ErrorCode.ALREADY_REPORTED);

    const existing = await this.prisma.report.findUnique({
      where: {
        reporterId_targetType_targetId: {
          reporterId: input.reporterId,
          targetType: input.targetType,
          targetId: input.targetId,
        },
      },
      select: { id: true },
    });
    if (existing) throw alreadyReported();

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        const result = await this.prisma.$transaction(async (tx) => {
          const found = await this.core.ensureOpenCase(
            tx,
            input.targetType,
            input.targetId,
            targetUserId,
          );
          if (!(await this.core.lockOpen(tx, found.id))) return null;
          const report = await tx.report.create({
            data: {
              caseId: found.id,
              reporterId: input.reporterId,
              targetType: input.targetType,
              targetId: input.targetId,
              targetUserId,
              reason: input.reason,
              details: input.details ?? null,
            },
            select: { id: true },
          });
          await this.core.refreshPriority(tx, found.id);
          return { reportId: report.id, caseId: found.id };
        });
        if (!result) continue; // the case was resolved concurrently: open a fresh one
        if (input.reason === 'COPYRIGHT') {
          await this.copyright
            .submit({
              reportId: result.reportId,
              caseId: result.caseId,
              targetType: input.targetType,
              targetId: input.targetId,
              reporterId: input.reporterId,
              details: input.details ?? null,
            })
            .catch(() => undefined);
        }
        this.events.emitServer({
          type: 'report_created',
          userId: input.reporterId,
          videoId: input.targetType === 'VIDEO' ? input.targetId : null,
          properties: { targetType: input.targetType, reason: input.reason },
        });
        return { id: result.reportId };
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          const target = JSON.stringify(err.meta?.target ?? '');
          if (target.includes('reporterId') || target.includes('reports')) throw alreadyReported();
          continue; // lost the race for the case row; retry
        }
        throw err;
      }
    }
    throw ApiException.conflict('Could not file the report, please retry');
  }
}
