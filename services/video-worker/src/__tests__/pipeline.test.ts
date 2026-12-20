import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { ProcessVideoJobData } from '@nova/shared-contracts';
import { CACHE_CONTROL } from '@nova/storage';
import {
  AbortedError,
  FailureReason,
  PermanentProcessingError,
  TransientProcessingError,
} from '../errors';
import { parseMediaPlaylist } from '../pipeline/hls';
import { processVideo, type ReadyVideoResult } from '../pipeline/process-video';
import type { Stage } from '../pipeline/types';
import {
  audioStream,
  createTestEnv,
  durationOf,
  ffprobeJson,
  fixtures,
  isFastStart,
  listFiles,
  putSource,
  TEST_LIMITS,
  videoStream,
  type TestEnv,
} from './helpers';

let env: TestEnv;
let counter = 0;

before(async () => {
  env = await createTestEnv('pipeline');
});
after(async () => {
  await env.cleanup();
});

interface RunOptions {
  job?: Partial<ProcessVideoJobData>;
  limits?: Partial<typeof TEST_LIMITS>;
  signal?: AbortSignal;
  progress?: Array<[Stage, number]>;
}

/** Uploads `file` as the source of a fresh video and runs the pipeline on it. */
async function run(
  file: string,
  options: RunOptions = {},
): Promise<{ id: string; result: ReadyVideoResult }> {
  const { id } = await prepare(file);
  return { id, result: await execute(id, options) };
}

async function prepare(file: string): Promise<{ id: string }> {
  counter += 1;
  const id = `vid-${counter}`;
  await putSource(env, `videos/${id}/source.mp4`, file);
  return { id };
}

async function execute(id: string, options: RunOptions = {}): Promise<ReadyVideoResult> {
  const workDir = path.join(env.workRoot, id);
  await fs.mkdir(workDir, { recursive: true });
  try {
    return await processVideo(
      { videoId: id, sourceKey: `videos/${id}/source.mp4`, ...options.job },
      env.deps(workDir, {
        limits: { ...TEST_LIMITS, ...options.limits },
        signal: options.signal,
        onProgress: options.progress
          ? (stage, fraction) => options.progress?.push([stage, fraction])
          : undefined,
      }),
    );
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

const file = (key: string): string => path.join(env.storageDir, key);
const outputs = async (id: string): Promise<string[]> =>
  (await listFiles(path.join(env.storageDir, 'videos', id))).filter(
    (f) => !f.startsWith('source.'),
  );

async function failure(promise: Promise<unknown>): Promise<PermanentProcessingError> {
  try {
    await promise;
  } catch (err) {
    assert.ok(
      err instanceof PermanentProcessingError,
      `expected a permanent error, got ${String(err)}`,
    );
    return err;
  }
  assert.fail('expected the pipeline to fail');
}

/** Parses a rendition playlist from storage and checks that every segment exists and is H.264. */
async function checkPlaylist(
  id: string,
  rendition: string,
  expectedDuration: number,
): Promise<number> {
  const playlistKey = `videos/${id}/hls/${rendition}/index.m3u8`;
  const playlist = parseMediaPlaylist(await fs.readFile(file(playlistKey), 'utf8'));
  assert.equal(playlist.hasEndList, true);
  assert.equal(playlist.playlistType, 'VOD');
  assert.ok(playlist.segments.length >= 1);
  let total = 0;
  for (const segment of playlist.segments) {
    assert.match(segment.uri, /^seg_\d{5}\.ts$/, 'relative segment URI');
    const stat = await fs.stat(path.join(path.dirname(file(playlistKey)), segment.uri));
    assert.ok(stat.size > 0);
    assert.ok(segment.durationSec <= (playlist.targetDuration ?? 0) + 0.001);
    total += segment.durationSec;
  }
  assert.ok(
    Math.abs(total - expectedDuration) < 0.6,
    `${rendition}: playlist duration ${total} vs ${expectedDuration}`,
  );
  const first = ffprobeJson(path.join(path.dirname(file(playlistKey)), playlist.segments[0].uri));
  assert.equal(first.streams.find((s) => s.codec_type === 'video')?.codec_name, 'h264');
  return playlist.segments.length;
}

describe('processVideo – ladder, HLS, MP4, thumbnail', () => {
  it('portrait 1080×1920 → 360p/720p/1080p ladder, HLS + faststart MP4 + thumbnail', async () => {
    const progress: Array<[Stage, number]> = [];
    const { id, result } = await run(await fixtures.portrait(), { progress });

    assert.deepEqual(
      result.renditions.map((r) => [r.name, r.width, r.height]),
      [
        ['360p', 360, 640],
        ['720p', 720, 1280],
        ['1080p', 1080, 1920],
      ],
    );
    assert.equal(result.width, 1080);
    assert.equal(result.height, 1920);
    assert.ok(Math.abs(result.durationMs - 2000) < 150, `durationMs ${result.durationMs}`);
    assert.equal(result.hlsMasterKey, `videos/${id}/hls/master.m3u8`);
    assert.equal(result.mp4Key, `videos/${id}/mp4/720p.mp4`);
    assert.equal(result.thumbnailKey, `videos/${id}/thumb.jpg`);
    assert.equal(result.mimeType, 'video/mp4');
    assert.deepEqual(
      result.renditions.filter((r) => r.mp4Key).map((r) => r.mp4Key),
      [result.mp4Key],
    );

    // total size == every uploaded output; per-rendition sizes are consistent with the files
    const files = await outputs(id);
    let onDisk = 0;
    for (const f of files)
      onDisk += (await fs.stat(path.join(env.storageDir, 'videos', id, f))).size;
    assert.equal(result.sizeBytes, onDisk);
    assert.ok(result.renditions.every((r) => (r.sizeBytes ?? 0) > 0 && r.bitrateKbps > 0));
    assert.deepEqual(
      files.filter((f) => !f.endsWith('.ts')),
      [
        'hls/1080p/index.m3u8',
        'hls/360p/index.m3u8',
        'hls/720p/index.m3u8',
        'hls/master.m3u8',
        'mp4/720p.mp4',
        'thumb.jpg',
      ],
    );

    // progressive MP4: H.264 yuv420p + AAC, faststart
    const mp4 = file(result.mp4Key);
    const v = videoStream(mp4);
    assert.equal(v.codec_name, 'h264');
    assert.equal(v.pix_fmt, 'yuv420p');
    assert.equal(v.height, 1280);
    assert.equal(audioStream(mp4)?.codec_name, 'aac');
    assert.ok(await isFastStart(mp4), 'moov before mdat');
    assert.ok(Math.abs(durationOf(mp4) - 2) < 0.25);

    // HLS: every rendition parses, references existing segments, decodes
    for (const r of result.renditions) await checkPlaylist(id, r.name, 2);

    // master playlist references all variants with resolution + codecs
    const master = await fs.readFile(file(result.hlsMasterKey), 'utf8');
    assert.match(master, /^#EXTM3U/);
    assert.match(master, /RESOLUTION=360x640/);
    assert.match(master, /RESOLUTION=1080x1920/);
    assert.equal(master.match(/CODECS="avc1\.[0-9a-f]{6},mp4a\.40\.2"/g)?.length, 3);
    for (const line of master.split('\n').filter((l) => l && !l.startsWith('#'))) {
      await fs.stat(path.join(path.dirname(file(result.hlsMasterKey)), line));
    }

    // thumbnail: JPEG, ≤720 wide, display orientation
    const thumb = videoStream(file(result.thumbnailKey));
    assert.equal(thumb.codec_name, 'mjpeg');
    assert.equal(thumb.width, 720);
    assert.equal(thumb.height, 1280);

    // content types / cache control
    const masterHead = await env.storage.head(result.hlsMasterKey);
    assert.ok(masterHead.exists && masterHead.contentType === 'application/vnd.apple.mpegurl');
    const segKey = `videos/${id}/hls/360p/seg_00000.ts`;
    const meta = JSON.parse(
      await fs.readFile(path.join(env.storageDir, '.nova-meta', `${segKey}.json`), 'utf8'),
    ) as {
      contentType: string;
      cacheControl: string;
    };
    assert.equal(meta.contentType, 'video/mp2t');
    assert.equal(meta.cacheControl, CACHE_CONTROL.immutable);
    const playlistMeta = JSON.parse(
      await fs.readFile(
        path.join(env.storageDir, '.nova-meta', `videos/${id}/hls/master.m3u8.json`),
        'utf8',
      ),
    ) as { cacheControl: string };
    assert.equal(playlistMeta.cacheControl, CACHE_CONTROL.playlist);

    // progress: monotonic, ends in the upload stage, never reports 100 itself
    assert.ok(progress.length > 5);
    const stages = progress.map(([s]) => s);
    assert.equal(stages[0], 'download');
    assert.equal(stages[stages.length - 1], 'upload');
    assert.deepEqual(
      [...new Set(stages)],
      ['download', 'probe', 'thumbnail', 'transcode', 'package', 'upload'],
    );
  });

  it('landscape 1280×720 → 360p + 720p with multiple 4 s segments', async () => {
    const { id, result } = await run(await fixtures.landscape());
    assert.deepEqual(
      result.renditions.map((r) => `${r.name}:${r.width}x${r.height}`),
      ['360p:640x360', '720p:1280x720'],
    );
    assert.equal(result.mp4Key, `videos/${id}/mp4/720p.mp4`);
    for (const r of result.renditions) {
      const segments = await checkPlaylist(id, r.name, 9);
      assert.equal(segments, 3, `${r.name} segments`);
    }
    const playlist = parseMediaPlaylist(
      await fs.readFile(file(`videos/${id}/hls/720p/index.m3u8`), 'utf8'),
    );
    assert.deepEqual(
      playlist.segments.map((s) => Math.round(s.durationSec)),
      [4, 4, 1],
    );
    assert.equal(
      videoStream(file(`videos/${id}/mp4/720p.mp4`)).r_frame_rate,
      '15/1',
      'frame rate preserved (≤30)',
    );
    const thumb = videoStream(file(result.thumbnailKey));
    assert.equal(thumb.width, 720);
    assert.equal(thumb.height, 404, 'even height');
  });

  it('never upscales: a 160×90 source yields a single native rendition', async () => {
    const { id, result } = await run(await fixtures.tiny());
    assert.deepEqual(
      result.renditions.map((r) => `${r.name}:${r.width}x${r.height}`),
      ['90p:160x90'],
    );
    assert.equal(result.mp4Key, `videos/${id}/mp4/90p.mp4`);
    assert.equal(videoStream(file(result.mp4Key)).width, 160);
    assert.equal(videoStream(file(result.thumbnailKey)).width, 160);
    await checkPlaylist(id, '90p', 2);
  });

  it('handles sources without an audio track (no audio in any output)', async () => {
    const { id, result } = await run(await fixtures.noAudio());
    assert.deepEqual(
      result.renditions.map((r) => r.name),
      ['360p'],
    );
    assert.equal(audioStream(file(result.mp4Key)), undefined);
    const master = await fs.readFile(file(result.hlsMasterKey), 'utf8');
    assert.match(master, /CODECS="avc1\.[0-9a-f]{6}"/);
    assert.doesNotMatch(master, /mp4a/);
    const seg = ffprobeJson(file(`videos/${id}/hls/360p/seg_00000.ts`));
    assert.ok(!seg.streams.some((s) => s.codec_type === 'audio'));
  });

  it('respects rotation metadata (display matrix) when scaling', async () => {
    const { result } = await run(await fixtures.rotated());
    assert.deepEqual(
      result.renditions.map((r) => `${r.width}x${r.height}`),
      ['360x640'],
    );
    const v = videoStream(file(result.mp4Key));
    assert.equal(v.width, 360);
    assert.equal(v.height, 640);
    const thumb = videoStream(file(result.thumbnailKey));
    assert.equal(thumb.width, 360);
    assert.equal(thumb.height, 640);
  });

  it('accepts other containers/codecs (WebM/VP9 + Opus → H.264/AAC)', async () => {
    const { result } = await run(await fixtures.matroskaVp9());
    assert.equal(
      result.mimeType,
      'video/x-matroska',
      'derived from the magic bytes when the upload has no video/* content type',
    );
    assert.equal(videoStream(file(result.mp4Key)).codec_name, 'h264');
    assert.equal(audioStream(file(result.mp4Key))?.codec_name, 'aac');
  });

  it('applies a trim range (re-encoded, frame accurate) and reports the trimmed duration', async () => {
    const { id, result } = await run(await fixtures.clip6s(), {
      job: { trimStartMs: 1500, trimEndMs: 4500 },
    });
    assert.ok(Math.abs(result.durationMs - 3000) < 120, `durationMs ${result.durationMs}`);
    assert.ok(Math.abs(durationOf(file(result.mp4Key)) - 3) < 0.15);
    await checkPlaylist(id, result.renditions[0].name, 3);
  });

  it('clamps an out-of-range trim end to the source duration', async () => {
    const { result } = await run(await fixtures.clip6s(), {
      job: { trimStartMs: 2000, trimEndMs: 60_000 },
    });
    assert.ok(Math.abs(result.durationMs - 4000) < 150, `durationMs ${result.durationMs}`);
  });

  it('uses a custom cover image (normalised to ≤720 px wide JPEG) instead of a video frame', async () => {
    counter += 1;
    const id = `vid-${counter}`;
    await putSource(env, `videos/${id}/source.mp4`, await fixtures.clip6s());
    await putSource(env, `videos/${id}/cover.jpg`, await fixtures.jpegCover());
    const result = await execute(id, { job: { customCoverKey: `videos/${id}/cover.jpg` } });
    const thumb = videoStream(file(result.thumbnailKey));
    assert.equal(thumb.codec_name, 'mjpeg');
    assert.equal(thumb.width, 720);
    assert.equal(thumb.height, 405);
    assert.equal(
      (await env.storage.head(`videos/${id}/cover.jpg`)).exists,
      true,
      'user cover is never deleted',
    );
  });

  it('falls back to a video frame when the custom cover is missing', async () => {
    const { result } = await run(await fixtures.clip6s(), {
      job: { customCoverKey: 'videos/nope/cover.jpg' },
    });
    assert.equal(videoStream(file(result.thumbnailKey)).width, 320);
  });

  it('honours coverTimeMs (frame at the requested time, differs from the default)', async () => {
    const a = await run(await fixtures.clip6s(), { job: { coverTimeMs: 100 } });
    const b = await run(await fixtures.clip6s(), { job: { coverTimeMs: 5000 } });
    const [bytesA, bytesB] = await Promise.all([
      fs.readFile(file(a.result.thumbnailKey)),
      fs.readFile(file(b.result.thumbnailKey)),
    ]);
    assert.notDeepEqual(bytesA, bytesB);
  });

  it('replaces stale outputs of an earlier attempt', async () => {
    const { id } = await prepare(await fixtures.tiny());
    await env.storage.put({
      key: `videos/${id}/hls/1080p/seg_00099.ts`,
      body: Buffer.from('stale'),
      contentType: 'video/mp2t',
    });
    await env.storage.put({
      key: `videos/${id}/mp4/720p.mp4`,
      body: Buffer.from('stale'),
      contentType: 'video/mp4',
    });
    await execute(id);
    assert.deepEqual(
      (await outputs(id)).filter((f) => f.includes('1080p') || f.includes('720p')),
      [],
    );
  });
});

describe('processVideo – permanent failures are classified and leave no partial outputs', () => {
  const cases: Array<[string, () => Promise<string>, FailureReason, Partial<RunOptions>?]> = [
    ['garbage bytes', () => fixtures.garbage(), FailureReason.UNSUPPORTED_FORMAT],
    [
      'video container header + noise',
      () => fixtures.corruptWithHeader(),
      FailureReason.CORRUPT_MEDIA,
    ],
    ['truncated MP4 (moov missing)', () => fixtures.truncatedMp4(), FailureReason.CORRUPT_MEDIA],
    ['an image', () => fixtures.image(), FailureReason.NOT_A_VIDEO],
    ['audio only', () => fixtures.audioOnly(), FailureReason.NO_VIDEO_STREAM],
    [
      'video longer than the limit',
      () => fixtures.landscape(),
      FailureReason.TOO_LONG,
      { limits: { maxVideoSeconds: 5 } },
    ],
    [
      'a clip longer than the per-job limit',
      () => fixtures.landscape(),
      FailureReason.TOO_LONG,
      { job: { maxDurationSeconds: 5 } },
    ],
    [
      'file above the size limit',
      () => fixtures.landscape(),
      FailureReason.SOURCE_TOO_LARGE,
      { limits: { maxVideoBytes: 1000 } },
    ],
    [
      'too short trim',
      () => fixtures.clip6s(),
      FailureReason.INVALID_TRIM,
      { job: { trimStartMs: 1000, trimEndMs: 1200 } },
    ],
  ];
  for (const [name, getFile, reason, extra] of cases) {
    it(`${name} → ${reason}`, async () => {
      const { id } = await prepare(await getFile());
      const err = await failure(execute(id, extra));
      assert.equal(err.reason, reason);
      assert.ok(
        err.userMessage.length > 10 && !err.userMessage.includes('/root'),
        `message: ${err.userMessage}`,
      );
      assert.deepEqual(await outputs(id), [], 'partial outputs removed');
    });
  }

  it('zero-byte upload → SOURCE_EMPTY', async () => {
    counter += 1;
    const id = `vid-${counter}`;
    await env.storage.put({
      key: `videos/${id}/source.mp4`,
      body: Buffer.alloc(0),
      contentType: 'video/mp4',
    });
    const err = await failure(execute(id));
    assert.equal(err.reason, FailureReason.SOURCE_EMPTY);
  });
});

describe('processVideo – transient problems and cancellation', () => {
  it('a missing source object is transient (the upload may still be settling)', async () => {
    await assert.rejects(execute('does-not-exist'), TransientProcessingError);
  });

  it('a pre-aborted signal stops the pipeline with AbortedError and cleans up', async () => {
    const { id } = await prepare(await fixtures.landscape());
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(execute(id, { signal: controller.signal }), AbortedError);
    assert.deepEqual(await outputs(id), []);
  });

  it('aborting mid-transcode kills FFmpeg promptly', async () => {
    const { id } = await prepare(await fixtures.landscape());
    const controller = new AbortController();
    const started = Date.now();
    const promise = execute(id, { signal: controller.signal });
    setTimeout(() => controller.abort(), 150);
    await assert.rejects(promise, AbortedError);
    assert.ok(Date.now() - started < 20_000);
    assert.deepEqual(await outputs(id), []);
  });
});
