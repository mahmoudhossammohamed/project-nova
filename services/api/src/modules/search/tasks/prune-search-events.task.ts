import { Injectable } from '@nestjs/common';
import { JOBS } from '@nova/shared-contracts';
import { MaintenanceTask, type MaintenanceTaskHandler } from '../../../common/maintenance';
import { PrismaService } from '../../../database';
import { SEARCH_EVENT_RETENTION_DAYS } from '../search-history.service';

/** `prune-search-events`: raw events older than the retention are only needed for trending windows. */
@Injectable()
@MaintenanceTask({ job: JOBS.PRUNE_SEARCH_EVENTS })
export class PruneSearchEventsTask implements MaintenanceTaskHandler {
  constructor(private readonly prisma: PrismaService) {}

  async run(): Promise<{ deleted: number }> {
    const cutoff = new Date(Date.now() - SEARCH_EVENT_RETENTION_DAYS * 86_400_000);
    const { count } = await this.prisma.searchEvent.deleteMany({
      where: { createdAt: { lt: cutoff } },
    });
    return { deleted: count };
  }
}
