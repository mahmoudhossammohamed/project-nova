import { Injectable } from '@nestjs/common';
import { JOBS } from '@nova/shared-contracts';
import { MaintenanceTask, type MaintenanceTaskHandler } from '../../../common/maintenance';
import { PrismaService } from '../../../database';
import { ANALYTICS_EVENT_RETENTION_DAYS } from '../events.service';

const BATCH = 10_000;
const MAX_BATCHES = 100;

/**
 * `prune-analytics-events`: raw events are kept for `ANALYTICS_EVENT_RETENTION_DAYS`; aggregates derived
 * from them live elsewhere. Deletes in bounded batches so a backlog never becomes one huge transaction.
 */
@Injectable()
@MaintenanceTask({ job: JOBS.PRUNE_ANALYTICS_EVENTS })
export class PruneAnalyticsEventsTask implements MaintenanceTaskHandler {
  constructor(private readonly prisma: PrismaService) {}

  async run(): Promise<{ deleted: number }> {
    const cutoff = new Date(Date.now() - ANALYTICS_EVENT_RETENTION_DAYS * 86_400_000);
    let deleted = 0;
    for (let i = 0; i < MAX_BATCHES; i++) {
      const count = await this.prisma.$executeRaw`
        DELETE FROM analytics_events WHERE id IN (
          SELECT id FROM analytics_events WHERE "receivedAt" < ${cutoff} LIMIT ${BATCH}
        )`;
      deleted += count;
      if (count < BATCH) break;
    }
    return { deleted };
  }
}
