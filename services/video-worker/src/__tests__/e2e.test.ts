import assert from 'node:assert/strict';
import * as path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  DEFAULT_JOB_OPTIONS,
  INTERNAL_TOKEN_HEADER,
  JOBS,
  QUEUES,
  type ProcessStoryJobData,
  type ProcessVideoJobData,
} from '@nova/shared-contracts';
import { Queue, QueueEvents, type Job, type JobsOptions } from 'bullmq';
import { Redis } from 'ioredis';
import sharp from 'sharp';
import { ApiClient } from '../api-client';
import type { WorkerConfig } from '../config';
import type { JobContext, JobOutcome } from '../jobs';
import { TRANSIENT_FAILURE_MESSAGE } from '../jobs';
import { silentLogger } from '../logger';
import { startWorkers, type WorkerHandle } from '../worker';
import {
  createTestEnv,
  fixtures,
  listFiles,
  putSource,
  startMockApi,
  testWorkerConfig,
  waitFor,
  type MockApi,
  type TestEnv,
} from './helpers';

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/3';
const JOB_OPTS: JobsOptions = {
  ...DEFAULT_JOB_OPTIONS,
  removeOnComplete: false,
  removeOnFail: false,
  backoff: { type: 'fixed', delay: 300 },
};

let env: TestEnv;
let api: MockApi;
let config: WorkerConfig;
let handle: WorkerHandle;
let videoQueue: Queue<ProcessVideoJobData, JobOutcome>;
let storyQueue: Queue<ProcessStoryJobData, JobOutcome>;
let videoEvents: QueueEvents;
let producerConnection: Redis;
let counter = 0;

before(async () => {
  env = await createTestEnv('e2e');
  api = await startMockApi();
  config = testWorkerConfig({
    storageDir: env.storageDir,
    tmpDir: path.join(env.rootDir, 'worker-tmp'),
    apiUrl: api.url,
    redisUrl: REDIS_URL,
  });
  producerConnection = new Redis(REDIS_URL, { maxRetriesPerRequest: null, protocol: 2 });
  const common = { connection: producerConnection, prefix: config.queuePrefix };
  videoQueue = new Queue(QUEUES.VIDEO_PROCESSING, common);
  storyQueue = new Queue(QUEUES.STORY_PROCESSING, common);
  videoEvents = new QueueEvents(QUEUES.VIDEO_PROCESSING, {
    connection: producerConnection,
    prefix: config.queuePrefix,
  });
  await videoEvents.waitUntilReady();
  const ctx: JobContext = {
    config,
    storage: env.storage,
    api: new ApiClient({ ...config.api, logger: silentLogger() }),
    logger: silentLogger(),
  };
  handle = startWorkers(ctx);
  await Promise.all([handle.videoWorker.waitUntilReady(), handle.storyWorker.waitUntilReady()]);
});

after(async () => {
  await handle?.close(5_000);
  await videoEvents?.close();
  await Promise.all([
    videoQueue?.obliterate({ force: true }),
    storyQueue?.obliterate({ force: true }),
  ]);
  await Promise.all([videoQueue?.close(), storyQueue?.close()]);
  // Remove anything left under the unique prefix (DB 3 is shared by test runs only).
  const keys = await producerConnection.keys(`${config.queuePrefix}:*`);
  if (keys.length > 0) await producerConnection.del(...keys);
  producerConnection.disconnect();
  await api?.close();
  await env?.cleanup();
});

const resultRequests = (id: string, kind: 'videos' | 'stories' = 'videos') =>
  api.requests.filter((r) => r.url === `/api/v1/internal/${kind}/${id}/processing-result`);
const progressRequests = (id: string) =>
  api.requests.filter((r) => r.url === `/api/v1/internal/videos/${id}/processing-progress`);
const outputs = async (id: string): Promise<string[]> =>
  (await listFiles(path.join(env.storageDir, 'videos', id))).filter(
    (f) => !f.startsWith('source.'),
  );

async function enqueueVideo(
  id: string,
  extra: Partial<ProcessVideoJobData> = {},
  opts: JobsOptions = {},
): Promise<Job<ProcessVideoJobData, JobOutcome>> {
  return videoQueue.add(
    JOBS.PROCESS_VIDEO,
    { videoId: id, sourceKey: `videos/${id}/source.mp4`, ...extra },
    { ...JOB_OPTS, ...opts },
  );
}

const newId = (prefix: string): string => `${prefix}-${(counter += 1)}`;

describe('worker end-to-end (real Redis DB 3, BullMQ, FFmpeg, local storage, in-process API)', () => {
  it('processes a video: progress callbacks first, then one READY result with the internal token', async () => {
    const id = newId('ok');
    await putSource(env, `videos/${id}/source.mp4`, await fixtures.portrait());
    const job = await enqueueVideo(id);
    const outcome = (await job.waitUntilFinished(videoEvents, 60_000)) as JobOutcome;
    assert.deepEqual(outcome, { status: 'READY' });

    const results = resultRequests(id);
    assert.equal(results.length, 1);
    const result = results[0].body as Record<string, unknown>;
    assert.equal(result.status, 'READY');
    assert.equal(result.hlsMasterKey, `videos/${id}/hls/master.m3u8`);
    assert.equal(result.mp4Key, `videos/${id}/mp4/720p.mp4`);
    assert.equal(result.thumbnailKey, `videos/${id}/thumb.jpg`);
    assert.equal(result.width, 1080);
    assert.equal(result.height, 1920);
    assert.equal(typeof result.durationMs, 'number');
    assert.equal(typeof result.sizeBytes, 'number');
    assert.equal((result.renditions as unknown[]).length, 3);

    for (const req of [...progressRequests(id), ...results]) {
      assert.equal(req.method, 'POST');
      assert.equal(req.headers[INTERNAL_TOKEN_HEADER], config.api.token);
      assert.match(String(req.headers['content-type']), /application\/json/);
    }

    const progress = progressRequests(id);
    assert.ok(progress.length >= 3, `progress calls: ${progress.length}`);
    const values = progress.map((p) => (p.body as { progress: number }).progress);
    assert.deepEqual(
      values,
      [...values].sort((a, b) => a - b),
      'monotonic',
    );
    assert.ok(values.every((v) => v >= 0 && v < 100));
    for (const p of progress) assert.equal(typeof (p.body as { stage: string }).stage, 'string');
    const order = api.requests.filter((r) => r.url.includes(`/videos/${id}/`));
    assert.equal(order[order.length - 1], results[0], 'result is the last callback');
    assert.ok(progress.every((p) => order.indexOf(p) < order.indexOf(results[0])));

    assert.ok((await outputs(id)).includes('hls/master.m3u8'));
    assert.deepEqual(await listFiles(config.tmpDir), [], 'work directory removed');
  });

  it('reports FAILED with a readable message for a permanent error and does not retry', async () => {
    const id = newId('bad');
    await putSource(env, `videos/${id}/source.mp4`, await fixtures.garbage());
    const job = await enqueueVideo(id);
    const outcome = (await job.waitUntilFinished(videoEvents, 30_000)) as JobOutcome;
    assert.equal(outcome.status, 'FAILED');
    assert.equal((outcome as { reason: string }).reason, 'UNSUPPORTED_FORMAT');

    const results = resultRequests(id);
    assert.equal(results.length, 1);
    const body = results[0].body as { status: string; error: string };
    assert.equal(body.status, 'FAILED');
    assert.match(body.error, /video/i);
    assert.equal(results[0].headers[INTERNAL_TOKEN_HEADER], config.api.token);
    const refreshed = await videoQueue.getJob(job.id as string);
    assert.equal(await refreshed?.getState(), 'completed', 'job completes: no pointless retries');
    assert.equal(refreshed?.attemptsMade, 1);
    assert.deepEqual(await outputs(id), []);
  });

  it('retries transient errors with BullMQ back-off and succeeds without reporting FAILED in between', async () => {
    const id = newId('retry');
    const job = await enqueueVideo(id); // the source object does not exist yet (storage hiccup)
    await waitFor(
      async () => ((await videoQueue.getJob(job.id as string))?.attemptsMade ?? 0) >= 1,
    );
    assert.equal(resultRequests(id).length, 0, 'no FAILED while attempts remain');
    await putSource(env, `videos/${id}/source.mp4`, await fixtures.tiny());
    const outcome = (await job.waitUntilFinished(videoEvents, 60_000)) as JobOutcome;
    assert.deepEqual(outcome, { status: 'READY' });
    const refreshed = await videoQueue.getJob(job.id as string);
    assert.ok((refreshed?.attemptsMade ?? 0) >= 2);
    const results = resultRequests(id);
    assert.equal(results.length, 1);
    assert.equal((results[0].body as { status: string }).status, 'READY');
  });

  it('retries when the result callback cannot be delivered, then delivers it', async () => {
    const id = newId('cb');
    await putSource(env, `videos/${id}/source.mp4`, await fixtures.tiny());
    let failures = 0;
    api.respond((req) => {
      if (
        req.url.endsWith(`/videos/${id}/processing-result`) &&
        failures < config.api.retries + 1
      ) {
        failures += 1;
        return 503; // the whole first attempt's callback budget is exhausted
      }
      return undefined;
    });
    try {
      const job = await enqueueVideo(id);
      const outcome = (await job.waitUntilFinished(videoEvents, 60_000)) as JobOutcome;
      assert.deepEqual(outcome, { status: 'READY' });
      const refreshed = await videoQueue.getJob(job.id as string);
      assert.equal(refreshed?.attemptsMade, 2);
      assert.equal(resultRequests(id).length, config.api.retries + 2);
    } finally {
      api.respond(() => undefined);
    }
  });

  it('reports FAILED on the final attempt of a transient failure and fails the job', async () => {
    const id = newId('final');
    const job = await enqueueVideo(id, {}, { attempts: 2, backoff: { type: 'fixed', delay: 100 } });
    await assert.rejects(job.waitUntilFinished(videoEvents, 30_000));
    const results = resultRequests(id);
    assert.equal(results.length, 1, 'exactly one FAILED, only after the last attempt');
    assert.deepEqual(results[0].body, { status: 'FAILED', error: TRANSIENT_FAILURE_MESSAGE });
    const refreshed = await videoQueue.getJob(job.id as string);
    assert.equal(await refreshed?.getState(), 'failed');
    assert.equal(refreshed?.attemptsMade, 2);
  });

  it('removes outputs when the API no longer knows the video (404 on the result callback)', async () => {
    const id = newId('gone');
    await putSource(env, `videos/${id}/source.mp4`, await fixtures.tiny());
    api.respond((req) => (req.url.endsWith(`/videos/${id}/processing-result`) ? 404 : undefined));
    try {
      const job = await enqueueVideo(id);
      assert.deepEqual(await job.waitUntilFinished(videoEvents, 60_000), { status: 'GONE' });
      assert.deepEqual(await outputs(id), []);
    } finally {
      api.respond(() => undefined);
    }
  });

  it('processes story jobs and posts to the story endpoint', async () => {
    const id = newId('story');
    const source = path.join(env.rootDir, `${id}.png`);
    await sharp({ create: { width: 2400, height: 3200, channels: 3, background: '#ccaa33' } })
      .png()
      .toFile(source);
    await putSource(env, `stories/author/${id}.png`, source);
    const events = new QueueEvents(QUEUES.STORY_PROCESSING, {
      connection: producerConnection,
      prefix: config.queuePrefix,
    });
    try {
      await events.waitUntilReady();
      const job = await storyQueue.add(
        JOBS.PROCESS_STORY,
        { storyId: id, sourceKey: `stories/author/${id}.png`, mediaType: 'IMAGE' },
        JOB_OPTS,
      );
      assert.deepEqual(await job.waitUntilFinished(events, 30_000), { status: 'READY' });
    } finally {
      await events.close();
    }
    const results = resultRequests(id, 'stories');
    assert.equal(results.length, 1);
    assert.deepEqual(results[0].body, {
      status: 'READY',
      mediaKey: `stories/${id}/media.jpg`,
      thumbnailKey: `stories/${id}/thumb.jpg`,
    });
    assert.equal(results[0].headers[INTERNAL_TOKEN_HEADER], config.api.token);
    assert.equal(progressRequests(id).length, 0);
    const media = await sharp(path.join(env.storageDir, `stories/${id}/media.jpg`)).metadata();
    assert.equal(media.width, 1080, '2400×3200 scaled to fit inside 1080×1920');
    assert.equal(media.height, 1440);
  });
});
