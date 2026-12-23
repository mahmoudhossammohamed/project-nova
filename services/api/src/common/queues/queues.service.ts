import { getQueueToken } from '@nestjs/bullmq';
import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DEFAULT_JOB_OPTIONS, QUEUES } from '@nova/shared-contracts';
import type { JobsOptions, Queue } from 'bullmq';
import { RedisService } from '../redis/redis.service';
import { withTimeout } from '../resilience';

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const ALL_QUEUE_NAMES: readonly QueueName[] = Object.values(QUEUES);

/** A healthy enqueue takes ~1 ms; anything near this means Redis is unreachable or saturated. */
export const ENQUEUE_TIMEOUT_MS = 3_000;

export class QueueUnavailableError extends Error {
  constructor(readonly queueName: QueueName) {
    super(`queue ${queueName} is unavailable (Redis down)`);
    this.name = 'QueueUnavailableError';
  }
}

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
  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly redis: RedisService,
  ) {}

  queue(name: QueueName): Queue {
    return this.moduleRef.get<Queue>(getQueueToken(name), { strict: false });
  }

  /**
   * Enqueues a job, failing fast instead of hanging while Redis is down: the BullMQ connection uses
   * `maxRetriesPerRequest: null`, so without this an enqueue would wait for Redis indefinitely and
   * hold the HTTP request open. Rejects with {@link QueueUnavailableError} when the connection is known
   * to be down and with `TimeoutError` after {@link ENQUEUE_TIMEOUT_MS}. Every caller handles the
   * rejection (503, direct-insert fallback, or log-and-continue). A timed-out command may still run
   * once Redis recovers, so callers use deterministic `jobId`s or idempotent consumers.
   */
  add<T extends object>(queue: QueueName, jobName: string, data: T, options?: JobsOptions) {
    if (!this.redis.available) return Promise.reject(new QueueUnavailableError(queue));
    return withTimeout(`enqueue:${queue}`, ENQUEUE_TIMEOUT_MS, () =>
      this.queue(queue).add(jobName, data, { ...DEFAULT_JOB_OPTIONS, ...options }),
    );
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled(ALL_QUEUE_NAMES.map((name) => this.queue(name).close()));
  }
}
