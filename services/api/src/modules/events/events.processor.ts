import { Processor, WorkerHost } from '@nestjs/bullmq';
import { QUEUES, type IngestAnalyticsEventsJobData } from '@nova/shared-contracts';
import type { Job } from 'bullmq';
import { EventsService } from './events.service';

/**
 * Consumes `analytics-events` inside the API process. Idempotent (`createMany … skipDuplicates` on the
 * event id), so BullMQ retries and duplicated client submissions are harmless. Exhausted jobs stay in
 * the failed set (dead letters) and can be replayed from the admin queue tools.
 */
@Processor(QUEUES.ANALYTICS_EVENTS, { concurrency: 4 })
export class EventsProcessor extends WorkerHost {
  constructor(private readonly events: EventsService) {
    super();
  }

  async process(job: Job<IngestAnalyticsEventsJobData>): Promise<{ inserted: number }> {
    return { inserted: await this.events.persist(job.data.events) };
  }
}
