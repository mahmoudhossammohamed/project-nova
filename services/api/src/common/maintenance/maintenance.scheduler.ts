import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { QUEUES } from '@nova/shared-contracts';
import type { Job, Queue } from 'bullmq';
import { AppConfigService } from '../../config';
import { MAINTENANCE_SCHEDULES } from './maintenance.schedules';
import { MaintenanceService } from './maintenance.service';

/**
 * Registers the repeatable jobs on boot (`upsertJobScheduler`: idempotent, safe with many instances).
 * Registration runs in the background: BullMQ connections queue commands until Redis is reachable, so
 * awaiting it here would keep the HTTP server (and its health probes) from starting during a Redis outage.
 */
@Injectable()
export class MaintenanceScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(MaintenanceScheduler.name);

  constructor(
    @InjectQueue(QUEUES.MAINTENANCE) private readonly queue: Queue,
    private readonly config: AppConfigService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.maintenanceEnabled) {
      this.logger.log('Maintenance scheduling disabled (MAINTENANCE_ENABLED=false)');
      return;
    }
    void this.registerSchedules();
  }

  async registerSchedules(): Promise<string[]> {
    const registered: string[] = [];
    for (const [job, schedule] of Object.entries(MAINTENANCE_SCHEDULES)) {
      if (!schedule) continue;
      try {
        await this.queue.upsertJobScheduler(
          job,
          schedule.every ? { every: schedule.every } : { pattern: schedule.pattern, tz: 'UTC' },
          {
            name: job,
            data: {},
            opts: { removeOnComplete: { count: 20 }, removeOnFail: { count: 100 } },
          },
        );
        registered.push(job);
      } catch (error) {
        this.logger.error(
          `Could not schedule "${job}": ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return registered;
  }
}

/** Consumes the `maintenance` queue and dispatches to the registered handlers. */
@Processor(QUEUES.MAINTENANCE)
export class MaintenanceProcessor extends WorkerHost {
  constructor(private readonly maintenance: MaintenanceService) {
    super();
  }

  async process(job: Job): Promise<void> {
    await this.maintenance.run(job.name);
  }
}
