import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ConfigError, loadConfig } from '../config';
import { AbortedError, TransientProcessingError } from '../errors';
import { runProcess } from '../ffmpeg/run';
import { buildEncodeArgs } from '../pipeline/transcode';
import { buildHlsArgs } from '../pipeline/hls';
import { buildThumbnailArgs } from '../pipeline/thumbnail';
import { planLadder } from '../pipeline/ladder';
import { PACKAGE_DIR, TMP_DIR } from './helpers';

const baseEnv = {
  REDIS_URL: 'redis://localhost:6379/3',
  INTERNAL_API_TOKEN: 'dev-token',
  STORAGE_PROVIDER: 'local',
  STORAGE_LOCAL_DIR: `${TMP_DIR}/config-test-storage`,
};

describe('loadConfig', () => {
  it('applies documented defaults', () => {
    const cfg = loadConfig(baseEnv, PACKAGE_DIR);
    assert.equal(cfg.videoConcurrency, 1);
    assert.equal(cfg.storyConcurrency, 1);
    assert.equal(cfg.limits.maxVideoSeconds, 180);
    assert.equal(cfg.limits.maxVideoBytes, 300 * 1024 * 1024);
    assert.equal(cfg.ffmpeg.ffmpegPath, 'ffmpeg');
    assert.equal(cfg.ffmpeg.preset, 'veryfast');
    assert.equal(cfg.healthPort, 3100);
    assert.equal(cfg.queuePrefix, 'bull');
    assert.equal(cfg.api.baseUrl, 'http://localhost:3000');
    assert.equal(cfg.storage.provider, 'local');
  });

  it('reads overrides and strips trailing slashes', () => {
    const cfg = loadConfig(
      {
        ...baseEnv,
        WORKER_CONCURRENCY: '2',
        FFMPEG_PATH: '/opt/ffmpeg',
        FFPROBE_PATH: '/opt/ffprobe',
        API_INTERNAL_URL: 'http://api:3000/',
        UPLOAD_MAX_VIDEO_SECONDS: '60',
        UPLOAD_MAX_VIDEO_MB: '50',
        WORKER_TMP_DIR: 'scratch',
        WORKER_HEALTH_PORT: '0',
        QUEUE_PREFIX: 'nova-ci',
        FFMPEG_PRESET: 'fast',
      },
      PACKAGE_DIR,
    );
    assert.equal(cfg.videoConcurrency, 2);
    assert.equal(cfg.api.baseUrl, 'http://api:3000');
    assert.equal(cfg.limits.maxVideoSeconds, 60);
    assert.equal(cfg.limits.maxVideoBytes, 50 * 1024 * 1024);
    assert.equal(cfg.tmpDir, `${PACKAGE_DIR}/scratch`);
    assert.equal(cfg.healthPort, 0);
    assert.equal(cfg.queuePrefix, 'nova-ci');
    assert.equal(cfg.ffmpeg.preset, 'fast');
  });

  it('reports every problem at once with explicit messages', () => {
    assert.throws(
      () =>
        loadConfig(
          {
            WORKER_CONCURRENCY: '0',
            FFMPEG_PRESET: 'warp',
            API_INTERNAL_URL: 'ftp://x',
            STORAGE_PROVIDER: 'ftp',
          },
          PACKAGE_DIR,
        ),
      (err: unknown) => {
        assert.ok(err instanceof ConfigError);
        const text = err.issues.join('\n');
        for (const needle of [
          'REDIS_URL',
          'INTERNAL_API_TOKEN',
          'WORKER_CONCURRENCY',
          'FFMPEG_PRESET',
          'API_INTERNAL_URL',
          'storage',
        ]) {
          assert.ok(text.includes(needle), `${needle} missing in:\n${text}`);
        }
        return true;
      },
    );
  });

  it('is strict in production: explicit API url, strong token, no local storage by default', () => {
    const prod = { ...baseEnv, NODE_ENV: 'production' };
    assert.throws(
      () => loadConfig(prod, PACKAGE_DIR),
      (err: unknown) =>
        err instanceof ConfigError &&
        /API_INTERNAL_URL/.test(err.message) &&
        /storage/.test(err.message),
    );
    const good = {
      ...prod,
      API_INTERNAL_URL: 'http://api:3000',
      INTERNAL_API_TOKEN: 'k'.repeat(40),
      STORAGE_ALLOW_LOCAL_IN_PRODUCTION: 'true',
      API_PUBLIC_URL: 'https://api.example.com',
      MEDIA_SIGNING_SECRET: 's'.repeat(48),
    };
    assert.equal(loadConfig(good, PACKAGE_DIR).nodeEnv, 'production');
    assert.throws(
      () => loadConfig({ ...good, INTERNAL_API_TOKEN: 'short' }, PACKAGE_DIR),
      /at least 32/,
    );
    assert.throws(
      () =>
        loadConfig(
          { ...good, INTERNAL_API_TOKEN: 'change-me-change-me-change-me-change-me' },
          PACKAGE_DIR,
        ),
      /placeholder/,
    );
  });
});

describe('command construction (no shell, no interpolation of untrusted values)', () => {
  const rung = planLadder(1920, 1080)[1];
  const encode = (sourcePath: string) =>
    buildEncodeArgs(
      {
        sourcePath,
        outputPath: '/work/out.mp4',
        videoStreamIndex: 0,
        audioStreamIndex: 1,
        rung,
        fps: { value: 30, expr: '30' },
        interlaced: false,
        startSec: 1.5,
        durationSec: 4,
      },
      { preset: 'veryfast', threads: 2 },
    );

  it('builds the expected H.264/AAC encode command', () => {
    const args = encode('/work/source.mp4');
    const pair = (flag: string): string => args[args.indexOf(flag) + 1];
    assert.equal(pair('-c:v'), 'libx264');
    assert.equal(pair('-preset'), 'veryfast');
    assert.equal(pair('-crf'), '24');
    assert.equal(pair('-maxrate'), '2800k');
    assert.equal(pair('-bufsize'), '5600k');
    assert.equal(pair('-g'), '60');
    assert.equal(pair('-keyint_min'), '60');
    assert.equal(pair('-sc_threshold'), '0');
    assert.equal(pair('-c:a'), 'aac');
    assert.equal(pair('-movflags'), '+faststart');
    assert.equal(pair('-threads'), '2');
    assert.equal(pair('-protocol_whitelist'), 'file');
    assert.equal(pair('-ss'), '1.500');
    assert.equal(pair('-t'), '4.000');
    assert.equal(pair('-map_metadata'), '-1');
    assert.match(pair('-vf'), /^fps=30,scale=1280:720:flags=lanczos,setsar=1,format=yuv420p$/);
    assert.ok(args.indexOf('-ss') < args.indexOf('-i'), 'input seek before -i');
  });

  it('omits audio options for silent sources and adds yadif for interlaced ones', () => {
    const args = buildEncodeArgs(
      {
        sourcePath: '/s.mp4',
        outputPath: '/o.mp4',
        videoStreamIndex: 0,
        audioStreamIndex: null,
        rung,
        fps: { value: 25, expr: '25' },
        interlaced: true,
        startSec: 0,
        durationSec: 4,
      },
      { preset: 'veryfast', threads: 0 },
    );
    assert.ok(args.includes('-an'));
    assert.ok(!args.includes('-c:a'));
    assert.ok(!args.includes('-ss'));
    assert.ok(!args.includes('-threads'));
    assert.match(args[args.indexOf('-vf') + 1], /^yadif=/);
  });

  it('keeps hostile file names as single argv entries', () => {
    const hostile = '/work/$(touch pwned); `id` | && "x" \n.mp4';
    for (const args of [
      encode(hostile),
      buildThumbnailArgs(
        {
          sourcePath: hostile,
          outputPath: '/o.jpg',
          videoStreamIndex: 0,
          atSec: 1,
          displayWidth: 1280,
          displayHeight: 720,
        },
        1,
      ),
      buildHlsArgs(hostile, '/hls/x'),
    ]) {
      assert.equal(args.filter((a) => a === hostile).length, 1);
      assert.equal(args[args.indexOf(hostile) - 1], '-i');
    }
  });

  it('builds HLS arguments for 4 s independent VOD segments', () => {
    const args = buildHlsArgs('/enc/720p.mp4', '/hls/720p');
    const pair = (flag: string): string => args[args.indexOf(flag) + 1];
    assert.equal(pair('-hls_time'), '4');
    assert.equal(pair('-hls_playlist_type'), 'vod');
    assert.equal(pair('-hls_flags'), 'independent_segments');
    assert.equal(pair('-hls_list_size'), '0');
    assert.equal(pair('-c'), 'copy');
    assert.equal(pair('-hls_segment_filename'), '/hls/720p/seg_%05d.ts');
    assert.equal(args[args.length - 1], '/hls/720p/index.m3u8');
  });

  it('thumbnail: ≤720 wide, never upscaled', () => {
    const vf = (w: number, h: number): string => {
      const args = buildThumbnailArgs(
        {
          sourcePath: '/s',
          outputPath: '/o.jpg',
          videoStreamIndex: 0,
          atSec: 0,
          displayWidth: w,
          displayHeight: h,
        },
        0,
      );
      return args[args.indexOf('-vf') + 1];
    };
    assert.match(vf(1920, 1080), /^scale=720:404:/);
    assert.match(vf(1080, 1920), /^scale=720:1280:/);
    assert.match(vf(160, 90), /^scale=160:90:/);
  });
});

describe('runProcess', () => {
  it('runs without a shell: metacharacters are plain arguments', async () => {
    const result = await runProcess(
      process.execPath,
      ['-e', 'process.stdout.write(process.argv[1])', '$(echo hacked); `id`'],
      { timeoutMs: 10_000 },
    );
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, '$(echo hacked); `id`');
  });

  it('captures exit status and stderr without throwing on non-zero exit', async () => {
    const result = await runProcess(
      process.execPath,
      ['-e', 'console.error("oops"); process.exit(3)'],
      { timeoutMs: 10_000 },
    );
    assert.equal(result.exitCode, 3);
    assert.match(result.stderr, /oops/);
  });

  it('kills the process on timeout', async () => {
    const started = Date.now();
    const result = await runProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      timeoutMs: 200,
    });
    assert.equal(result.timedOut, true);
    assert.ok(Date.now() - started < 5000);
  });

  it('kills the process on abort and rejects with AbortedError', async () => {
    const controller = new AbortController();
    const promise = runProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      timeoutMs: 60_000,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 100);
    await assert.rejects(promise, AbortedError);
    await assert.rejects(
      runProcess(process.execPath, ['-e', ''], { timeoutMs: 1000, signal: controller.signal }),
      AbortedError,
    );
  });

  it('reports a missing binary as a transient error', async () => {
    await assert.rejects(
      runProcess('/nonexistent/ffmpeg-binary', [], { timeoutMs: 1000 }),
      TransientProcessingError,
    );
  });

  it('streams stdout lines', async () => {
    const lines: string[] = [];
    await runProcess(process.execPath, ['-e', 'console.log("a"); console.log("b")'], {
      timeoutMs: 10_000,
      onStdoutLine: (l) => lines.push(l),
    });
    assert.deepEqual(lines, ['a', 'b']);
  });
});
