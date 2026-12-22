import { Injectable, Logger } from '@nestjs/common';
import { JOBS } from '@nova/shared-contracts';
import { PrismaService } from '../../../database';
import { AppConfigService } from '../../../config';
import {
  MaintenanceTask,
  type MaintenanceContext,
  type MaintenanceTaskHandler,
} from '../../../common/maintenance';
import { AccountPurgeService } from '../account-purge.service';

/** `delete-expired-accounts`: irreversibly purges accounts whose deletion grace period is over. */
@Injectable()
@MaintenanceTask({ job: JOBS.DELETE_EXPIRED_ACCOUNTS })
export class DeleteExpiredAccountsTask implements MaintenanceTaskHandler {
  private readonly logger = new Logger(DeleteExpiredAccountsTask.name);

  constructor(private readonly purge: AccountPurgeService) {}

  async run(): Promise<void> {
    const results = await this.purge.purgeDue();
    const purged = results.filter((r) => r.outcome !== 'skipped').length;
    if (results.length > 0) {
      this.logger.log(`Purged ${purged} of ${results.length} due account(s)`);
    }
  }
}

const TOKEN_RETENTION_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Piggybacks on the account-deletion job (no job of its own) to drop long-expired refresh / one-time tokens and
 * phone codes, and to enforce the audit-log retention period (`AUDIT_LOG_RETENTION_DAYS`, `0` keeps everything).
 */
@Injectable()
@MaintenanceTask({ job: JOBS.DELETE_EXPIRED_ACCOUNTS })
export class PruneExpiredTokensTask implements MaintenanceTaskHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  async run(context: MaintenanceContext): Promise<void> {
    const threshold = new Date(context.startedAt.getTime() - TOKEN_RETENTION_MS);
    await this.prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: threshold } } });
    await this.prisma.authToken.deleteMany({ where: { expiresAt: { lt: threshold } } });
    await this.prisma.phoneVerification.deleteMany({ where: { expiresAt: { lt: threshold } } });
    const retentionDays = this.config.retention.auditLogDays;
    if (retentionDays > 0) {
      await this.prisma.auditLog.deleteMany({
        where: {
          createdAt: { lt: new Date(context.startedAt.getTime() - retentionDays * DAY_MS) },
        },
      });
    }
  }
}
