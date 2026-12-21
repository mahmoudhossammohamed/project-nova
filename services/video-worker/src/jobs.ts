import {
  DEFAULT_JOB_OPTIONS,
  type ProcessStoryJobData,
  type ProcessVideoJobData,
} from '@nova/shared-contracts';
import type { StorageProvider } from '@nova/storage';
import type { ApiClient } from './api-client';
import type { WorkerConfig } from './config';
import { AbortedError, errorMessage, isPermanent } from './errors';
import type { Logger } from './logger';
import { cleanupStoryOutputs, processStory } from './pipeline/process-story';
import { cleanupVideoOutputs, processVideo } from './pipeline/process-video';
import type { PipelineDeps } from './pipeline/types';
import { ProgressReporter } from './progress-reporter';
import { withWorkDir } from './work-dir';

export interface JobContext {
  config: WorkerConfig;
  storage: StorageProvider;
  api: ApiClient;
  logger: Logger;
}

/** The subset of a BullMQ `Job` the handlers rely on (keeps them testable without Redis). */
export interface JobLike<T> {
  id?: string;
  name: string;
  data: T;
  attemptsMade: number;
  opts: { attempts?: number };
}

export type JobOutcome =
  | { status: 'READY' }
  | { status: 'FAILED'; reason: string }
  /** The API no longer knows the entity (deleted meanwhile); outputs were removed. */
  | { status: 'GONE' };

export const TRANSIENT_FAILURE_MESSAGE =
  'Processing failed because of a temporary problem on our side. Please try uploading again.';

const attemptInfo = (
  job: JobLike<unknown>,
): { attempt: number; maxAttempts: number; isFinal: boolean } => {
  const maxAttempts = job.opts.attempts ?? DEFAULT_JOB_OPTIONS.attempts;
  const attempt = job.attemptsMade + 1;
  return { attempt, maxAttempts, isFinal: attempt >= maxAttempts };
};

const isAbort = (err: unknown, signal?: AbortSignal): boolean =>
  err instanceof AbortedError || (signal?.aborted === true && !isPermanent(err));

function pipelineDeps(ctx: JobContext, workDir: string, signal?: AbortSignal): PipelineDeps {
  return {
    storage: ctx.storage,
    ffmpeg: ctx.config.ffmpeg,
    limits: ctx.config.limits,
    logger: ctx.logger,
    signal,
    workDir,
  };
}

/**
 * `process-video`:
 *  - success → progress callbacks, then `READY` result;
 *  - permanent (bad input) → `FAILED` result with a readable message and the job *completes* (no retries);
 *  - transient → throws so BullMQ retries; on the last attempt `FAILED` is reported first;
 *  - abort (worker shutdown) → throws `AbortedError`; nothing is reported and the job is re-queued.
 */
export async function handleProcessVideo(
  job: JobLike<ProcessVideoJobData>,
  ctx: JobContext,
  signal?: AbortSignal,
): Promise<JobOutcome> {
  const { videoId } = job.data;
  const { attempt, maxAttempts, isFinal } = attemptInfo(job);
  const log = ctx.logger.child({ jobId: job.id, videoId, attempt, maxAttempts });
  const reporter = new ProgressReporter(
    (update) => ctx.api.postVideoProgress(videoId, update),
    ctx.config.api.progressThrottleMs,
  );
  const idempotencyKey = `${job.name}:${job.id ?? videoId}:result`;
  const startedAt = Date.now();
  log.info('video job started');

  try {
    const result = await withWorkDir(ctx.config.tmpDir, `video-${videoId}`, (workDir) =>
      processVideo(job.data, {
        ...pipelineDeps(ctx, workDir, signal),
        logger: log,
        onProgress: reporter.report,
      }),
    );
    await reporter.close();
    const outcome = await ctx.api.postVideoResult(videoId, result, idempotencyKey);
    if (outcome === 'gone') {
      log.warn('API does not know this video any more; removing outputs');
      await cleanupVideoOutputs(ctx.storage, videoId).catch(() => undefined);
      return { status: 'GONE' };
    }
    log.info(
      { durationMs: Date.now() - startedAt, renditions: result.renditions.map((r) => r.name) },
      'video job done',
    );
    return { status: 'READY' };
  } catch (err) {
    await reporter.close();
    if (isAbort(err, signal)) {
      log.warn('video job aborted (shutdown)');
      throw err instanceof AbortedError ? err : new AbortedError();
    }
    if (isPermanent(err)) {
      log.warn(
        { reason: err.reason, err: err.message, cause: errorMessage(err.cause) },
        'video rejected',
      );
      const outcome = await ctx.api.postVideoResult(
        videoId,
        { status: 'FAILED', error: err.userMessage, rejected: true, failureReason: err.reason },
        idempotencyKey,
      );
      if (outcome === 'gone')
        await cleanupVideoOutputs(ctx.storage, videoId).catch(() => undefined);
      return { status: 'FAILED', reason: err.reason };
    }
    log.error({ err }, 'video job failed');
    if (isFinal) {
      await ctx.api
        .postVideoResult(
          videoId,
          { status: 'FAILED', error: TRANSIENT_FAILURE_MESSAGE },
          idempotencyKey,
        )
        .catch((reportErr: unknown) =>
          log.error({ err: errorMessage(reportErr) }, 'could not report final failure'),
        );
      await cleanupVideoOutputs(ctx.storage, videoId).catch(() => undefined);
    }
    throw err;
  }
}

/** `process-story`: same failure semantics as {@link handleProcessVideo}, no progress callbacks. */
export async function handleProcessStory(
  job: JobLike<ProcessStoryJobData>,
  ctx: JobContext,
  signal?: AbortSignal,
): Promise<JobOutcome> {
  const { storyId, sourceKey } = job.data;
  const { attempt, maxAttempts, isFinal } = attemptInfo(job);
  const log = ctx.logger.child({ jobId: job.id, storyId, attempt, maxAttempts });
  const idempotencyKey = `${job.name}:${job.id ?? storyId}:result`;
  log.info({ mediaType: job.data.mediaType }, 'story job started');

  try {
    const result = await withWorkDir(ctx.config.tmpDir, `story-${storyId}`, (workDir) =>
      processStory(job.data, { ...pipelineDeps(ctx, workDir, signal), logger: log }),
    );
    const outcome = await ctx.api.postStoryResult(storyId, result, idempotencyKey);
    if (outcome === 'gone') {
      await cleanupStoryOutputs(ctx.storage, storyId, sourceKey).catch(() => undefined);
      return { status: 'GONE' };
    }
    log.info('story job done');
    return { status: 'READY' };
  } catch (err) {
    if (isAbort(err, signal)) throw err instanceof AbortedError ? err : new AbortedError();
    if (isPermanent(err)) {
      log.warn({ reason: err.reason, err: err.message }, 'story rejected');
      const outcome = await ctx.api.postStoryResult(
        storyId,
        { status: 'FAILED', error: err.userMessage },
        idempotencyKey,
      );
      if (outcome === 'gone')
        await cleanupStoryOutputs(ctx.storage, storyId, sourceKey).catch(() => undefined);
      return { status: 'FAILED', reason: err.reason };
    }
    log.error({ err }, 'story job failed');
    if (isFinal) {
      await ctx.api
        .postStoryResult(
          storyId,
          { status: 'FAILED', error: TRANSIENT_FAILURE_MESSAGE },
          idempotencyKey,
        )
        .catch((reportErr: unknown) =>
          log.error({ err: errorMessage(reportErr) }, 'could not report final failure'),
        );
      await cleanupStoryOutputs(ctx.storage, storyId, sourceKey).catch(() => undefined);
    }
    throw err;
  }
}
