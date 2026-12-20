import { getQueueToken } from '@nestjs/bullmq';
import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DEFAULT_JOB_OPTIONS, QUEUES } from '@nova/shared-contracts';
import type { JobsOptions, Queue } from 'bullmq';

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const ALL_QUEUE_NAMES: readonly QueueName[] = Object.values(QUEUES);

/**
 * Typed access to the BullMQ producers (one per entry of `QUEUES`, all sharing a single Redis
 * connection and `DEFAULT_JOB_OPTIONS`).
 *
 * ```ts
 * await queues.add(QUEUES.VIDEO_PROCESSING, JOBS.PROCESS_VIDEO, data, { jobId: `video-${id}` });
 * ```
 * Alternatively inject one queue directly with `@InjectQueue(QUEUES.MAIL)` from `@nestjs/bullmq`.
 */
@Injectable()
export class QueuesService implements OnApplicationShutdown {
  constructor(private readonly moduleRef: ModuleRef) {}

  queue(name: QueueName): Queue {
    return this.moduleRef.get<Queue>(getQueueToken(name), { strict: false });
  }

  add<T extends object>(queue: QueueName, jobName: string, data: T, options?: JobsOptions) {
    return this.queue(queue).add(jobName, data, { ...DEFAULT_JOB_OPTIONS, ...options });
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled(ALL_QUEUE_NAMES.map((name) => this.queue(name).close()));
  }
}
