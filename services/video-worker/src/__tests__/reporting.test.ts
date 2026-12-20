import assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { INTERNAL_TOKEN_HEADER } from '@nova/shared-contracts';
import { ApiCallbackError, ApiClient } from '../api-client';
import { buildMasterPlaylist, codecsString, parseMediaPlaylist } from '../pipeline/hls';
import type { ProbeResult } from '../ffmpeg/probe';
import { silentLogger } from '../logger';
import { ProgressReporter } from '../progress-reporter';
import { overallProgress } from '../pipeline/types';
import { startMockApi } from './helpers';

describe('master/media playlists', () => {
  it('builds a master playlist with ascending variants and complete attributes', () => {
    const text = buildMasterPlaylist([
      {
        uri: '720p/index.m3u8',
        bandwidth: 2_500_000,
        averageBandwidth: 2_000_000,
        width: 1280,
        height: 720,
        frameRate: 30,
        codecs: 'avc1.64001f,mp4a.40.2',
      },
      {
        uri: '360p/index.m3u8',
        bandwidth: 800_000,
        averageBandwidth: 600_000,
        width: 640,
        height: 360,
        frameRate: 29.97,
        codecs: 'avc1.64001e,mp4a.40.2',
      },
    ]);
    const lines = text.trim().split('\n');
    assert.equal(lines[0], '#EXTM3U');
    assert.ok(lines.includes('#EXT-X-INDEPENDENT-SEGMENTS'));
    assert.equal(
      lines[3],
      '#EXT-X-STREAM-INF:BANDWIDTH=800000,AVERAGE-BANDWIDTH=600000,RESOLUTION=640x360,FRAME-RATE=29.970,CODECS="avc1.64001e,mp4a.40.2"',
    );
    assert.equal(lines[4], '360p/index.m3u8');
    assert.equal(lines[6], '720p/index.m3u8');
    assert.ok(text.endsWith('\n'));
  });

  it('parses media playlists and requires EXTINF for every segment', () => {
    const parsed = parseMediaPlaylist(
      '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:4.000000,\nseg_00000.ts\n#EXTINF:1.500000,\nseg_00001.ts\n#EXT-X-ENDLIST\n',
    );
    assert.deepEqual(
      parsed.segments.map((s) => [s.uri, s.durationSec]),
      [
        ['seg_00000.ts', 4],
        ['seg_00001.ts', 1.5],
      ],
    );
    assert.equal(parsed.hasEndList, true);
    assert.equal(parsed.targetDuration, 4);
    assert.equal(parsed.playlistType, 'VOD');
    assert.throws(() => parseMediaPlaylist('#EXTM3U\nseg.ts\n'), /no #EXTINF/);
    assert.throws(() => parseMediaPlaylist('<html>'), /Not an M3U8/);
  });

  it('derives RFC 6381 codec strings from the encoded stream', () => {
    const probe = (profile: string, level: number, audio: boolean): ProbeResult => ({
      formatName: 'mov',
      durationSec: 1,
      sizeBytes: 1,
      bitRate: 1,
      streamCount: 1,
      audio: audio ? { index: 1, codec: 'aac', durationSec: 1 } : null,
      video: {
        index: 0,
        codec: 'h264',
        profile,
        level,
        width: 2,
        height: 2,
        sarNum: 1,
        sarDen: 1,
        rotation: 0,
        fps: 30,
        durationSec: 1,
        interlaced: false,
        attachedPicture: false,
      },
    });
    assert.equal(codecsString(probe('High', 31, true)), 'avc1.64001f,mp4a.40.2');
    assert.equal(codecsString(probe('Main', 40, false)), 'avc1.4d0028');
    assert.equal(codecsString(probe('Constrained Baseline', 30, true)), 'avc1.42c01e,mp4a.40.2');
    assert.equal(codecsString(probe('High', 0, true)), 'avc1.640028,mp4a.40.2');
  });
});

describe('overallProgress', () => {
  it('maps stage fractions onto a monotonic 0..99 scale', () => {
    assert.equal(overallProgress('download', 0), 0);
    assert.equal(overallProgress('download', 1), 10);
    assert.equal(overallProgress('transcode', 0.5), 53);
    assert.equal(overallProgress('upload', 1), 99);
    assert.equal(overallProgress('upload', 5), 99);
    assert.equal(overallProgress('probe', Number.NaN), 10);
  });
});

describe('ProgressReporter', () => {
  it('throttles, stays monotonic and flushes on stage change', async () => {
    const sent: Array<{ progress: number; stage: string }> = [];
    let clock = 1000;
    const reporter = new ProgressReporter(
      async (u) => void sent.push(u),
      1000,
      () => clock,
    );
    reporter.report('download', 0); // sent immediately (stage change)
    reporter.report('download', 0.5);
    reporter.report('download', 0.6); // throttled
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(
      sent.map((s) => s.progress),
      [0],
    );
    reporter.report('probe', 0.5); // stage change flushes despite throttle
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(
      sent.map((s) => s.progress),
      [0, 13],
    );
    clock += 2000;
    reporter.report('transcode', 0);
    reporter.report('download', 1); // lower than current → never goes backwards
    await reporter.close();
    assert.ok(sent.every((s, i) => i === 0 || s.progress >= sent[i - 1].progress));
  });

  it('does not send anything after close()', async () => {
    const sent: number[] = [];
    const reporter = new ProgressReporter(async (u) => void sent.push(u.progress), 0);
    reporter.report('download', 0.2);
    await reporter.close();
    const before = sent.length;
    reporter.report('upload', 1);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sent.length, before);
  });

  it('keeps going when the sink fails', async () => {
    let calls = 0;
    const reporter = new ProgressReporter(async () => {
      calls += 1;
      throw new Error('boom');
    }, 0);
    reporter.report('download', 0.1);
    reporter.report('probe', 0.1);
    await reporter.close();
    assert.ok(calls >= 1);
  });
});

describe('ApiClient', () => {
  const client = (
    url: string,
    over: Partial<ConstructorParameters<typeof ApiClient>[0]> = {},
  ): ApiClient =>
    new ApiClient({
      baseUrl: url,
      token: 'tok-123',
      timeoutMs: 1000,
      retries: 3,
      retryBaseDelayMs: 1,
      progressThrottleMs: 0,
      logger: silentLogger(),
      sleep: async () => undefined,
      ...over,
    });

  it('sends the internal token, JSON body and idempotency key to the right path', async () => {
    const api = await startMockApi();
    try {
      const outcome = await client(api.url).postVideoResult(
        'vid 1',
        { status: 'FAILED', error: 'bad' },
        'k1',
      );
      assert.equal(outcome, 'accepted');
      const req = api.requests[0];
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/api/v1/internal/videos/vid%201/processing-result');
      assert.equal(req.headers[INTERNAL_TOKEN_HEADER], 'tok-123');
      assert.equal(req.headers['content-type'], 'application/json');
      assert.equal(req.headers['idempotency-key'], 'k1');
      assert.deepEqual(req.body, { status: 'FAILED', error: 'bad' });

      await client(api.url).postVideoProgress('v2', { progress: 42, stage: 'transcode' });
      assert.equal(api.requests[1].url, '/api/v1/internal/videos/v2/processing-progress');
      await client(api.url).postStoryResult('s1', {
        status: 'READY',
        mediaKey: 'stories/s1/media.jpg',
      });
      assert.equal(api.requests[2].url, '/api/v1/internal/stories/s1/processing-result');
    } finally {
      await api.close();
    }
  });

  it('retries 5xx/429 with back-off and then succeeds', async () => {
    const api = await startMockApi();
    try {
      const sleeps: number[] = [];
      api.respond((req) =>
        api.requests.length <= 2 ? 503 : req.url.endsWith('x') ? 200 : undefined,
      );
      const outcome = await client(api.url, {
        sleep: async (ms) => void sleeps.push(ms),
      }).postVideoResult('v', { status: 'FAILED', error: 'e' });
      assert.equal(outcome, 'accepted');
      assert.equal(api.requests.length, 3);
      assert.equal(sleeps.length, 2);
      assert.ok(sleeps[1] > sleeps[0] * 0.9, 'exponential back-off');
    } finally {
      await api.close();
    }
  });

  it('gives up after the configured retries and throws ApiCallbackError', async () => {
    const api = await startMockApi();
    try {
      api.respond(() => 500);
      await assert.rejects(
        client(api.url, { retries: 2 }).postVideoResult('v', { status: 'FAILED', error: 'e' }),
        (err: unknown) => err instanceof ApiCallbackError && err.status === 500,
      );
      assert.equal(api.requests.length, 3);
    } finally {
      await api.close();
    }
  });

  it('does not retry client errors; 404/410 mean gone; 409 counts as accepted', async () => {
    const api = await startMockApi();
    try {
      api.respond(() => 401);
      await assert.rejects(
        client(api.url).postVideoResult('v', { status: 'FAILED', error: 'e' }),
        (err: unknown) => err instanceof ApiCallbackError && err.status === 401,
      );
      assert.equal(api.requests.length, 1);
      api.respond(() => 404);
      assert.equal(
        await client(api.url).postVideoResult('v', { status: 'FAILED', error: 'e' }),
        'gone',
      );
      api.respond(() => 410);
      assert.equal(
        await client(api.url).postStoryResult('s', { status: 'FAILED', error: 'e' }),
        'gone',
      );
      api.respond(() => 409);
      assert.equal(
        await client(api.url).postVideoResult('v', { status: 'FAILED', error: 'e' }),
        'accepted',
      );
    } finally {
      await api.close();
    }
  });

  it('retries network errors and request timeouts', async () => {
    let hits = 0;
    const server = http.createServer((req, res) => {
      hits += 1;
      if (hits === 1) return void req.socket.destroy();
      if (hits === 2) return; // never answers → timeout
      res.writeHead(204).end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const outcome = await client(url, { timeoutMs: 150 }).postVideoResult('v', {
        status: 'FAILED',
        error: 'e',
      });
      assert.equal(outcome, 'accepted');
      assert.equal(hits, 3);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });

  it('never throws from a progress update', async () => {
    await client('http://127.0.0.1:1', { retries: 1 }).postVideoProgress('v', {
      progress: 1,
      stage: 'download',
    });
  });
});
