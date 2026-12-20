import { Processor, WorkerHost } from '@nestjs/bullmq';
import { QUEUES, type SendMailJobData } from '@nova/shared-contracts';
import type { Job } from 'bullmq';
import { MailService } from './mail.service';

/** Consumes the `mail` queue inside the API process. */
@Processor(QUEUES.MAIL, { concurrency: 5 })
export class MailProcessor extends WorkerHost {
  constructor(private readonly mail: MailService) {
    super();
  }

  async process(job: Job<SendMailJobData>): Promise<void> {
    await this.mail.deliver(job.data);
  }
}
