import { Processor, WorkerHost } from '@nestjs/bullmq';
import { QUEUES, type SendPushJobData } from '@nova/shared-contracts';
import type { Job } from 'bullmq';
import { PushService } from './push.service';

/** Consumes the `push` queue inside the API process. */
@Processor(QUEUES.PUSH, { concurrency: 5 })
export class PushProcessor extends WorkerHost {
  constructor(private readonly push: PushService) {
    super();
  }

  async process(job: Job<SendPushJobData>): Promise<void> {
    await this.push.deliver(job.data);
  }
}
