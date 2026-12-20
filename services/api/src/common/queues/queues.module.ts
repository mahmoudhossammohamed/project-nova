import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { DEFAULT_JOB_OPTIONS } from '@nova/shared-contracts';
import { AppConfigService } from '../../config';
import { RedisService } from '../redis/redis.service';
import { ALL_QUEUE_NAMES, QueuesService } from './queues.service';

/**
 * BullMQ producers for every queue in `QUEUES` over ONE shared Redis connection. Feature modules that
 * consume a queue declare a `@Processor(QUEUES.X)` provider; producers just inject `QueuesService`
 * (or `@InjectQueue`).
 */
@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [RedisService, AppConfigService],
      useFactory: (redis: RedisService, config: AppConfigService) => ({
        prefix: config.redis.queuePrefix,
        // BullMQ requires `maxRetriesPerRequest: null` on connections used by workers.
        connection: redis.createConnection({
          maxRetriesPerRequest: null,
          connectionName: 'nova-api-bullmq',
        }),
        defaultJobOptions: DEFAULT_JOB_OPTIONS,
      }),
    }),
    BullModule.registerQueue(...ALL_QUEUE_NAMES.map((name) => ({ name }))),
  ],
  providers: [QueuesService],
  exports: [BullModule, QueuesService],
})
export class QueuesModule {}
