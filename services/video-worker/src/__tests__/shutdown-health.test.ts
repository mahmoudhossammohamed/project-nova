import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  DEFAULT_JOB_OPTIONS,
  JOBS,
  QUEUES,
  type ProcessVideoJobData,
} from '@nova/shared-contracts';
import { Queue, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { ApiClient } from '../api-client';
import { startHealthServer } from '../health';
import type { JobContext, JobOutcome } from '../jobs';
import { silentLogger } from '../logger';
import { removeStaleWorkDirs, withWorkDir } from '../work-dir';
import { startWorkers } from '../worker';
import {
  createTestEnv,
  fixtures,
  listFiles,
  putSource,
  startMockApi,
  testWorkerConfig,
  waitFor,
  TMP_DIR,
  FFMPEG,
  FFPROBE,
} from './helpers';

const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/3';

describe('graceful shutdown', () => {
  const prefix = `nova-shutdown-${randomUUID().slice(0, 8)}`;
  let connection: Redis;
  let queue: Queue<ProcessVideoJobData, JobOutcome>;

  before(() => {
    connection = new Redis(REDIS_URL, { maxRetriesPerRequest: null, protocol: 2 });
    queue = new Queue(QUEUES.VIDEO_PROCESSING, { connection, prefix });
  });
  after(async () => {
    await queue.obliterate({ force: true }).catch(() => undefined);
    await queue.close();
    const keys = await connection.keys(`${prefix}:*`);
    if (keys.length > 0) await connection.del(...keys);
    connection.disconnect();
  });

  it('returns an interrupted job to the queue without reporting FAILED or burning an attempt, and another worker finishes it', async () => {
    const env = await createTestEnv('shutdown');
    const api = await startMockApi();
    const config = testWorkerConfig({
      storageDir: env.storageDir,
      tmpDir: path.join(env.rootDir, 'worker-tmp'),
      apiUrl: api.url,
      redisUrl: REDIS_URL,
      queuePrefix: prefix,
    });
    const ctx: JobContext = {
      config,
      storage: env.storage,
      api: new ApiClient({ ...config.api, logger: silentLogger() }),
      logger: silentLogger(),
    };
    const id = 'shutdown-1';
    await putSource(env, `videos/${id}/source.mp4`, await fixtures.landscape());
    const first = startWorkers(ctx);
    let second: ReturnType<typeof startWorkers> | undefined;
    try {
      await first.videoWorker.waitUntilReady();
      const job = await queue.add(
        JOBS.PROCESS_VIDEO,
        { videoId: id, sourceKey: `videos/${id}/source.mp4` },
        { ...DEFAULT_JOB_OPTIONS, removeOnComplete: false },
      );
      await waitFor(() =>
        api.requests.some((r) => r.url.includes(`/videos/${id}/processing-progress`)),
      );

      await first.close(50); // grace period shorter than the job ⇒ the job is aborted and handed back
      assert.equal(
        api.requests.filter((r) => r.url.endsWith('/processing-result')).length,
        0,
        'an interruption is not a failure',
      );
      const state = await waitFor(async () => {
        const s = await (await queue.getJob(job.id as string))?.getState();
        return s === 'waiting' || s === 'completed' ? s : undefined;
      });
      assert.equal(state, 'waiting');
      assert.deepEqual(await listFiles(config.tmpDir), [], 'work directory removed');

      second = startWorkers(ctx);
      const events = new QueueEvents(QUEUES.VIDEO_PROCESSING, { connection, prefix });
      try {
        await events.waitUntilReady();
        assert.deepEqual(await job.waitUntilFinished(events, 60_000), { status: 'READY' });
      } finally {
        await events.close();
      }
      const finished = await queue.getJob(job.id as string);
      assert.equal(finished?.attemptsMade, 1, 'the interrupted run did not consume an attempt');
      assert.equal(api.requests.filter((r) => r.url.endsWith('/processing-result')).length, 1);
    } finally {
      await first.close(50).catch(() => undefined);
      await second?.close(1_000);
      await api.close();
      await env.cleanup();
    }
  });
});

describe('health endpoint', () => {
  const health = (
    redis: { ping: () => Promise<'PONG'> },
    ffmpegPath = FFMPEG,
    isShuttingDown?: () => boolean,
  ) =>
    startHealthServer(
      { redis, ffmpegPath, ffprobePath: FFPROBE, logger: silentLogger(), isShuttingDown },
      0,
      '127.0.0.1',
    );
  const get = async (
    port: number,
    p: string,
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    const res = await fetch(`http://127.0.0.1:${port}${p}`);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  it('is healthy when Redis answers and FFmpeg runs', async () => {
    const srv = await health({ ping: async () => 'PONG' });
    try {
      const res = await get(srv.port, '/health');
      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'ok');
      assert.equal(res.body.redis, 'ok');
      assert.equal(res.body.ffmpeg, 'ok');
      assert.equal((await get(srv.port, '/health/live')).status, 200);
      assert.equal((await get(srv.port, '/nope')).status, 404);
    } finally {
      await srv.close();
    }
  });

  it('turns unhealthy when Redis is down, FFmpeg is missing, or the worker is shutting down', async () => {
    const redisDown = await health({ ping: async () => Promise.reject(new Error('down')) });
    const noFfmpeg = await health({ ping: async () => 'PONG' }, '/nonexistent/ffmpeg');
    let stopping = false;
    const shuttingDown = await health({ ping: async () => 'PONG' }, FFMPEG, () => stopping);
    try {
      const a = await get(redisDown.port, '/health');
      assert.equal(a.status, 503);
      assert.equal(a.body.redis, 'error');
      assert.equal(a.body.ffmpeg, 'ok');
      const b = await get(noFfmpeg.port, '/health');
      assert.equal(b.status, 503);
      assert.equal(b.body.ffmpeg, 'error');
      assert.equal((await get(shuttingDown.port, '/health')).status, 200);
      stopping = true;
      assert.equal((await get(shuttingDown.port, '/health')).status, 503);
      assert.equal((await get(shuttingDown.port, '/health/live')).status, 200);
    } finally {
      await Promise.all([redisDown.close(), noFfmpeg.close(), shuttingDown.close()]);
    }
  });
});

describe('work directories', () => {
  const root = path.join(TMP_DIR, 'workdir-test');

  after(() => fs.rm(root, { recursive: true, force: true }));

  it('are private per job and removed even when the job throws', async () => {
    let seen = '';
    await assert.rejects(
      withWorkDir(root, 'video/../../evil id', async (dir) => {
        seen = dir;
        await fs.writeFile(path.join(dir, 'x'), 'data');
        throw new Error('boom');
      }),
      /boom/,
    );
    assert.ok(
      path.relative(root, seen).split(path.sep).length === 1,
      'label cannot escape the root',
    );
    assert.deepEqual(await listFiles(root), []);
    assert.equal(
      await fs.stat(seen).then(
        () => true,
        () => false,
      ),
      false,
    );
  });

  it('removes only stale directories at boot', async () => {
    await fs.mkdir(path.join(root, 'old'), { recursive: true });
    await fs.mkdir(path.join(root, 'fresh'), { recursive: true });
    const past = new Date(Date.now() - 3 * 3600_000);
    await fs.utimes(path.join(root, 'old'), past, past);
    assert.equal(await removeStaleWorkDirs(root, 3600_000), 1);
    assert.deepEqual((await fs.readdir(root)).sort(), ['fresh']);
    assert.equal(await removeStaleWorkDirs(path.join(root, 'missing'), 1000), 0);
  });
});
