import {
  JOBS,
  QUEUES,
  type ProcessStoryJobData,
  type ProcessVideoJobData,
} from '@nova/shared-contracts';
import { Worker, WaitingError, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { AbortedError, errorMessage } from './errors';
import { handleProcessStory, handleProcessVideo, type JobContext, type JobOutcome } from './jobs';

export interface WorkerHandle {
  videoWorker: Worker<ProcessVideoJobData, JobOutcome>;
  storyWorker: Worker<ProcessStoryJobData, JobOutcome>;
  connection: Redis;
  /** Stops taking jobs, waits for active ones up to `graceMs`, then aborts them (they return to the queue). */
  close: (graceMs: number) => Promise<void>;
}

export function createRedisConnection(url: string): Redis {
  // BullMQ requires `maxRetriesPerRequest: null` for blocking connections. ioredis 6 defaults to
  // RESP3; `protocol: 2` keeps the v5 wire protocol.
  return new Redis(url, { maxRetriesPerRequest: null, enableReadyCheck: true, protocol: 2 });
}

const LOCK_DURATION_MS = 120_000;

/**
 * Wraps a handler so that a shutdown abort puts the job back into the wait list (without consuming a
 * retry attempt) instead of failing it.
 */
function bullProcessor<T>(
  handler: (job: Job<T, JobOutcome>, signal: AbortSignal | undefined) => Promise<JobOutcome>,
  ctx: JobContext,
) {
  // The 3-parameter signature is required: BullMQ only passes an AbortSignal to processors declaring it.
  return async (
    job: Job<T, JobOutcome>,
    token?: string,
    signal?: AbortSignal,
  ): Promise<JobOutcome> => {
    try {
      return await handler(job, signal);
    } catch (err) {
      if (err instanceof AbortedError) {
        ctx.logger.warn({ jobId: job.id }, 'returning job to the queue');
        await job.moveToWait(token);
        throw new WaitingError();
      }
      throw err;
    }
  };
}

export function startWorkers(ctx: JobContext): WorkerHandle {
  const { config, logger } = ctx;
  const connection = createRedisConnection(config.redisUrl);
  const common = {
    connection,
    prefix: config.queuePrefix,
    lockDuration: LOCK_DURATION_MS,
    maxStalledCount: 1,
  };

  const videoWorker = new Worker<ProcessVideoJobData, JobOutcome>(
    QUEUES.VIDEO_PROCESSING,
    bullProcessor<ProcessVideoJobData>(async (job, signal) => {
      if (job.name !== JOBS.PROCESS_VIDEO)
        throw new Error(`Unexpected job ${job.name} on ${QUEUES.VIDEO_PROCESSING}`);
      return handleProcessVideo(job, ctx, signal);
    }, ctx),
    { ...common, concurrency: config.videoConcurrency },
  );
  const storyWorker = new Worker<ProcessStoryJobData, JobOutcome>(
    QUEUES.STORY_PROCESSING,
    bullProcessor<ProcessStoryJobData>(async (job, signal) => {
      if (job.name !== JOBS.PROCESS_STORY)
        throw new Error(`Unexpected job ${job.name} on ${QUEUES.STORY_PROCESSING}`);
      return handleProcessStory(job, ctx, signal);
    }, ctx),
    { ...common, concurrency: config.storyConcurrency },
  );

  for (const [name, worker] of [
    ['video', videoWorker],
    ['story', storyWorker],
  ] as const) {
    worker.on('error', (err) =>
      logger.error({ err: errorMessage(err), worker: name }, 'worker error'),
    );
    worker.on('failed', (job, err) =>
      logger.warn(
        { jobId: job?.id, worker: name, attemptsMade: job?.attemptsMade, err: err.message },
        'job attempt failed',
      ),
    );
    worker.on('completed', (job, outcome) =>
      logger.info({ jobId: job.id, worker: name, outcome: outcome?.status }, 'job finished'),
    );
  }

  const close = async (graceMs: number): Promise<void> => {
    const closing = Promise.all([videoWorker.close(), storyWorker.close()]);
    let timer: NodeJS.Timeout | undefined;
    const timedOut = await Promise.race([
      closing.then(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(true), graceMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (timedOut) {
      logger.warn(
        { graceMs },
        'grace period over; aborting active jobs so they return to the queue',
      );
      videoWorker.cancelAllJobs('shutdown');
      storyWorker.cancelAllJobs('shutdown');
      await closing;
    }
    connection.disconnect();
  };

  return { videoWorker, storyWorker, connection, close };
}
