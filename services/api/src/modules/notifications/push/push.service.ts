import { Inject, Injectable, Logger } from '@nestjs/common';
import { JOBS, QUEUES, type SendPushJobData } from '@nova/shared-contracts';
import { PrismaService } from '../../../database';
import { AppConfigService } from '../../../config';
import { QueuesService } from '../../../common/queues';
import { PUSH_PROVIDER, type PushProvider } from './push.provider';

/** Queues push notifications (`push` queue) and delivers them through the configured `PushProvider`. */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queues: QueuesService,
    private readonly config: AppConfigService,
    @Inject(PUSH_PROVIDER) private readonly provider: PushProvider,
  ) {}

  /** Never throws: a push outage must not break the request that triggered it. */
  async enqueue(job: SendPushJobData): Promise<void> {
    try {
      if (!this.provider.delivers) {
        this.logger.debug(`Push skipped for ${job.userId}: no push provider configured`);
        return;
      }
      if (!this.config.fcm.queueEnabled) {
        await this.deliver(job);
        return;
      }
      await this.queues.add(QUEUES.PUSH, JOBS.SEND_PUSH, job, {
        removeOnComplete: true,
        removeOnFail: { age: 24 * 3600 },
      });
    } catch (err) {
      this.logger.error(`Failed to queue push: ${(err as Error).message}`);
    }
  }

  /** Sends to every registered device of the user and deletes tokens the provider reports as invalid. */
  async deliver(job: SendPushJobData): Promise<void> {
    const devices = await this.prisma.deviceToken.findMany({
      where: { userId: job.userId },
      select: { token: true },
    });
    if (devices.length === 0) return;
    const result = await this.provider.send(
      devices.map((d) => d.token),
      { title: job.title, body: job.body, data: job.data },
    );
    if (result.invalidTokens.length > 0) {
      await this.prisma.deviceToken.deleteMany({ where: { token: { in: result.invalidTokens } } });
      this.logger.log(`Removed ${result.invalidTokens.length} invalid device token(s)`);
    }
  }
}
