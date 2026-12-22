import { Inject, Injectable, Logger } from '@nestjs/common';
import { JOBS } from '@nova/shared-contracts';
import type { StorageProvider } from '@nova/storage';
import { AuditService } from '../../common/audit';
import {
  MaintenanceTask,
  type MaintenanceContext,
  type MaintenanceTaskHandler,
} from '../../common/maintenance';
import { STORAGE_PROVIDER } from '../../common/media';
import { AppConfigService } from '../../config';
import { PrismaService } from '../../database';
import { Prisma } from '../../generated/prisma/client';
import { UserNoticeService } from '../moderation/user-notice.service';

const DAY_MS = 86_400_000;
const BATCH = 100;

/**
 * Approved verifications expire (`VERIFICATION_VALIDITY_DAYS`): the badge and the creator / business account
 * type are removed, the user is told and can apply again. Piggybacks on the 30-minute maintenance job.
 */
@Injectable()
@MaintenanceTask({ job: JOBS.DELETE_EXPIRED_ACCOUNTS })
export class ExpireVerificationsTask implements MaintenanceTaskHandler {
  private readonly logger = new Logger(ExpireVerificationsTask.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notices: UserNoticeService,
  ) {}

  async run(context: MaintenanceContext): Promise<{ expired: number }> {
    const due = await this.prisma.verificationRequest.findMany({
      where: { status: 'APPROVED', expiresAt: { lte: context.startedAt } },
      orderBy: { expiresAt: 'asc' },
      take: BATCH,
      select: { id: true, userId: true },
    });
    let expired = 0;
    for (const request of due) {
      const done = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.verificationRequest.updateMany({
          where: { id: request.id, status: 'APPROVED' },
          data: { status: 'REVOKED', reviewedAt: context.startedAt },
        });
        if (claimed.count !== 1) return false;
        const stillCovered = await tx.verificationRequest.count({
          where: {
            userId: request.userId,
            status: 'APPROVED',
            OR: [{ expiresAt: null }, { expiresAt: { gt: context.startedAt } }],
          },
        });
        if (stillCovered === 0) {
          await tx.user.update({
            where: { id: request.userId },
            data: { isVerified: false, verifiedAt: null, accountType: 'PERSONAL' },
          });
        }
        await this.audit.logWithin(tx, {
          action: 'verification.expired',
          entityType: 'verification_request',
          entityId: request.id,
          metadata: { userId: request.userId },
        });
        return stillCovered === 0;
      });
      if (done) {
        expired += 1;
        await this.notices.send({
          userId: request.userId,
          kind: 'VERIFICATION_REVOKED',
          reason: 'Your verification expired. You can apply again at any time.',
          entityType: 'verification_request',
          entityId: request.id,
          mail: false,
        });
      }
    }
    if (expired > 0) this.logger.log(`Expired ${expired} verification(s)`);
    return { expired };
  }
}

/**
 * Evidence minimisation: uploaded verification documents are deleted `VERIFICATION_EVIDENCE_RETENTION_DAYS` after
 * the decision (rejected requests additionally keep them for the appeal window). A pending appeal keeps the
 * evidence of the decision it contests. Only the object and its asset row are removed; the decision itself,
 * the reviewer, the reason and the audit trail stay.
 */
@Injectable()
@MaintenanceTask({ job: JOBS.DELETE_EXPIRED_ACCOUNTS })
export class PurgeVerificationEvidenceTask implements MaintenanceTaskHandler {
  private readonly logger = new Logger(PurgeVerificationEvidenceTask.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
    @Inject(STORAGE_PROVIDER) private readonly storage: StorageProvider,
  ) {}

  async run(context: MaintenanceContext): Promise<{ purged: number }> {
    const { evidenceRetentionDays, appealWindowDays } = this.config.verification;
    const decidedBefore = new Date(context.startedAt.getTime() - evidenceRetentionDays * DAY_MS);
    const rejectedBefore = new Date(
      context.startedAt.getTime() - Math.max(evidenceRetentionDays, appealWindowDays) * DAY_MS,
    );
    const candidates = await this.prisma.verificationRequest.findMany({
      where: {
        evidencePurgedAt: null,
        OR: [
          { status: { in: ['APPROVED', 'REVOKED'] }, reviewedAt: { lte: decidedBefore } },
          { status: 'REJECTED', reviewedAt: { lte: rejectedBefore } },
        ],
        NOT: { appeal: { status: 'PENDING' } },
      },
      orderBy: { reviewedAt: 'asc' },
      take: BATCH,
    });
    let purged = 0;
    for (const request of candidates) {
      const info = (request.submittedInfo ?? {}) as { documentKeys?: string[] };
      const keys = info.documentKeys ?? [];
      for (const key of keys) {
        await this.storage.delete(key).catch((error: unknown) => {
          this.logger.warn(`Could not delete evidence ${key}: ${String(error)}`);
        });
      }
      if (keys.length > 0) {
        await this.prisma.mediaAsset.deleteMany({ where: { key: { in: keys } } });
      }
      await this.prisma.verificationRequest.update({
        where: { id: request.id },
        data: {
          evidencePurgedAt: context.startedAt,
          submittedInfo: { ...info, documentKeys: [] } as Prisma.InputJsonValue,
        },
      });
      await this.audit.log({
        action: 'verification.evidence_purged',
        entityType: 'verification_request',
        entityId: request.id,
        metadata: { documents: keys.length },
      });
      purged += 1;
    }
    if (purged > 0) this.logger.log(`Purged the evidence of ${purged} verification request(s)`);
    return { purged };
  }
}
