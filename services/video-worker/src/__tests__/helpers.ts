import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';
import { LocalStorageProvider } from '@nova/storage';
import type { FfmpegConfig, LimitsConfig, WorkerConfig } from '../config';
import { silentLogger } from '../logger';
import type { PipelineDeps } from '../pipeline/types';

export const PACKAGE_DIR = path.resolve(__dirname, '..', '..');
export const TMP_DIR = path.join(PACKAGE_DIR, 'tmp');
const FIXTURE_DIR = path.join(TMP_DIR, 'fixtures');
const FIXTURE_VERSION = 'v1';

export const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
export const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';

export const TEST_FFMPEG: FfmpegConfig = {
  ffmpegPath: FFMPEG,
  ffprobePath: FFPROBE,
  preset: 'ultrafast',
  threads: 0,
  timeoutMs: 120_000,
};

export const TEST_LIMITS: LimitsConfig = {
  maxVideoSeconds: 30,
  maxVideoBytes: 50 * 1024 * 1024,
  maxImageBytes: 10 * 1024 * 1024,
};

function runSync(bin: string, args: string[]): string {
  const result = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`${bin} ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout;
}

/** Generates (once, cached in the gitignored `tmp/fixtures`) a media fixture with FFmpeg. */
export async function fixture(name: string, ffmpegArgs: string[]): Promise<string> {
  await fs.mkdir(FIXTURE_DIR, { recursive: true });
  const ext = path.extname(name);
  const target = path.join(FIXTURE_DIR, `${FIXTURE_VERSION}-${name}`);
  if (
    await fs.stat(target).then(
      () => true,
      () => false,
    )
  )
    return target;
  const partial = path.join(FIXTURE_DIR, `.${process.pid}-${randomUUID()}${ext}`);
  runSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...ffmpegArgs, partial]);
  await fs.rename(partial, target);
  return target;
}

const testsrc = (size: string, rate: number, seconds: number): string[] => [
  '-f',
  'lavfi',
  '-i',
  `testsrc2=size=${size}:rate=${rate}:duration=${seconds}`,
];
const sine = (seconds: number): string[] => [
  '-f',
  'lavfi',
  '-i',
  `sine=frequency=440:duration=${seconds}`,
];
const x264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];

export const fixtures = {
  portrait: () =>
    fixture('portrait-1080x1920.mp4', [
      ...testsrc('1080x1920', 24, 2),
      ...sine(2),
      ...x264,
      '-c:a',
      'aac',
      '-shortest',
    ]),
  landscape: () =>
    fixture('landscape-1280x720.mp4', [
      ...testsrc('1280x720', 15, 9),
      ...sine(9),
      ...x264,
      '-c:a',
      'aac',
      '-shortest',
    ]),
  tiny: () =>
    fixture('tiny-160x90.mp4', [
      ...testsrc('160x90', 15, 2),
      ...sine(2),
      ...x264,
      '-c:a',
      'aac',
      '-shortest',
    ]),
  noAudio: () => fixture('noaudio-640x360.mp4', [...testsrc('640x360', 15, 2), ...x264]),
  clip6s: () =>
    fixture('clip-320x240-6s.mp4', [
      ...testsrc('320x240', 15, 6),
      ...sine(6),
      ...x264,
      '-c:a',
      'aac',
      '-shortest',
    ]),
  matroskaVp9: () =>
    fixture('vp9-320x240.webm', [
      ...testsrc('320x240', 15, 2),
      ...sine(2),
      '-c:v',
      'libvpx-vp9',
      '-deadline',
      'realtime',
      '-cpu-used',
      '8',
      '-b:v',
      '300k',
      '-c:a',
      'libopus',
      '-shortest',
    ]),
  audioOnly: () => fixture('audio-only.mp4', [...sine(2), '-c:a', 'aac']),
  image: () => fixture('still.png', [...testsrc('320x240', 1, 1), '-frames:v', '1']),
  jpegCover: () =>
    fixture('cover-1600x900.jpg', [...testsrc('1600x900', 1, 1), '-frames:v', '1', '-q:v', '3']),
  /** 640×360 stored landscape with a 90° display matrix ⇒ displays as 360×640. */
  rotated: async () => {
    const base = await fixture('rotate-base-640x360.mp4', [
      ...testsrc('640x360', 15, 2),
      ...sine(2),
      ...x264,
      '-c:a',
      'aac',
      '-shortest',
    ]);
    return fixture('rotated-90.mp4', ['-display_rotation:v:0', '90', '-i', base, '-c', 'copy']);
  },
  /** An MP4 whose `moov` atom (written last) is missing. */
  truncatedMp4: async () => {
    const base = await fixture('truncate-base.mp4', [...testsrc('320x240', 15, 3), ...x264]);
    const bytes = await fs.readFile(base);
    const target = path.join(FIXTURE_DIR, `${FIXTURE_VERSION}-truncated.mp4`);
    await fs.writeFile(target, bytes.subarray(0, Math.floor(bytes.length * 0.6)));
    return target;
  },
  garbage: async () => {
    const target = path.join(FIXTURE_DIR, `${FIXTURE_VERSION}-garbage.mp4`);
    await fs.mkdir(FIXTURE_DIR, { recursive: true });
    await fs.writeFile(target, randomBytes(4096));
    return target;
  },
  /** An ISO-BMFF header followed by noise: passes the magic-byte sniff, fails in ffprobe. */
  corruptWithHeader: async () => {
    const target = path.join(FIXTURE_DIR, `${FIXTURE_VERSION}-corrupt-header.mp4`);
    await fs.mkdir(FIXTURE_DIR, { recursive: true });
    const header = Buffer.from([
      0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f,
      0x6d, 0x6d, 0x70, 0x34, 0x31,
    ]);
    await fs.writeFile(target, Buffer.concat([header, randomBytes(8192)]));
    return target;
  },
};

export interface FfprobeJson {
  streams: Array<Record<string, string | number | undefined>>;
  format: { duration?: string; format_name?: string; size?: string };
}

export function ffprobeJson(file: string): FfprobeJson {
  return JSON.parse(
    runSync(FFPROBE, [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      file,
    ]),
  ) as FfprobeJson;
}

export function videoStream(file: string): Record<string, string | number | undefined> {
  const stream = ffprobeJson(file).streams.find((s) => s.codec_type === 'video');
  if (!stream) throw new Error(`no video stream in ${file}`);
  return stream;
}

export function audioStream(file: string): Record<string, string | number | undefined> | undefined {
  return ffprobeJson(file).streams.find((s) => s.codec_type === 'audio');
}

export function durationOf(file: string): number {
  return Number(ffprobeJson(file).format.duration);
}

/** True when the `moov` atom comes before `mdat` (progressive download / `+faststart`). */
export async function isFastStart(file: string): Promise<boolean> {
  const handle = await fs.open(file, 'r');
  try {
    let offset = 0;
    const header = Buffer.alloc(16);
    let moovAt = -1;
    let mdatAt = -1;
    const { size } = await handle.stat();
    while (offset < size && (moovAt < 0 || mdatAt < 0)) {
      await handle.read(header, 0, 16, offset);
      let atomSize = header.readUInt32BE(0);
      const type = header.toString('latin1', 4, 8);
      if (atomSize === 1) atomSize = Number(header.readBigUInt64BE(8));
      if (type === 'moov') moovAt = offset;
      if (type === 'mdat') mdatAt = offset;
      if (atomSize < 8) break;
      offset += atomSize;
    }
    return moovAt >= 0 && mdatAt >= 0 && moovAt < mdatAt;
  } finally {
    await handle.close();
  }
}

export interface TestEnv {
  rootDir: string;
  storageDir: string;
  workRoot: string;
  storage: LocalStorageProvider;
  deps: (workDir: string, overrides?: Partial<PipelineDeps>) => PipelineDeps;
  cleanup: () => Promise<void>;
}

export async function createTestEnv(label = 'test'): Promise<TestEnv> {
  const rootDir = path.join(TMP_DIR, 'runs', `${label}-${randomUUID().slice(0, 8)}`);
  const storageDir = path.join(rootDir, 'storage');
  const workRoot = path.join(rootDir, 'work');
  await fs.mkdir(storageDir, { recursive: true });
  await fs.mkdir(workRoot, { recursive: true });
  const storage = new LocalStorageProvider({
    provider: 'local',
    rootDir: storageDir,
    apiPublicUrl: 'http://localhost:3000',
    signingSecret: 'test-signing-secret-0123456789abcdef0123',
  });
  return {
    rootDir,
    storageDir,
    workRoot,
    storage,
    deps: (workDir, overrides = {}) => ({
      storage,
      ffmpeg: TEST_FFMPEG,
      limits: TEST_LIMITS,
      logger: silentLogger(),
      workDir,
      ...overrides,
    }),
    cleanup: () => fs.rm(rootDir, { recursive: true, force: true }),
  };
}

/** Puts a local file into storage as the upload source. */
export async function putSource(env: TestEnv, key: string, file: string): Promise<void> {
  await env.storage.upload(key, file, 'application/octet-stream');
}

export function testWorkerConfig(
  overrides: Partial<WorkerConfig> & {
    storageDir: string;
    tmpDir: string;
    apiUrl: string;
    redisUrl?: string;
    queuePrefix?: string;
  },
): WorkerConfig {
  const { storageDir, tmpDir, apiUrl, redisUrl, queuePrefix, ...rest } = overrides;
  return {
    nodeEnv: 'test',
    logLevel: 'silent',
    redisUrl: redisUrl ?? 'redis://localhost:6379/3',
    queuePrefix: queuePrefix ?? `nova-test-${randomUUID().slice(0, 8)}`,
    videoConcurrency: 1,
    storyConcurrency: 1,
    tmpDir,
    healthPort: 0,
    healthHost: '127.0.0.1',
    shutdownGraceMs: 2_000,
    limits: TEST_LIMITS,
    ffmpeg: TEST_FFMPEG,
    api: {
      baseUrl: apiUrl,
      token: 'test-internal-token-0123456789abcdef0123',
      timeoutMs: 5_000,
      retries: 2,
      retryBaseDelayMs: 10,
      progressThrottleMs: 0,
    },
    storage: {
      provider: 'local',
      rootDir: storageDir,
      apiPublicUrl: 'http://localhost:3000',
      signingSecret: 'test-signing-secret-0123456789abcdef0123',
    },
    ...rest,
  };
}

export interface RecordedRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: unknown;
  at: number;
}

export interface MockApi {
  url: string;
  requests: RecordedRequest[];
  /** Return a status to override the default 204 for a request (e.g. to simulate outages). */
  respond: (handler: (req: RecordedRequest) => number | undefined) => void;
  close: () => Promise<void>;
}

/** In-process stand-in for the API's internal endpoints. */
export async function startMockApi(): Promise<MockApi> {
  const requests: RecordedRequest[] = [];
  let handler: (req: RecordedRequest) => number | undefined = () => undefined;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        // keep raw text
      }
      const recorded: RecordedRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body,
        at: Date.now(),
      };
      requests.push(recorded);
      const status = handler(recorded) ?? 204;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(status === 204 ? undefined : '{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    respond: (h) => {
      handler = h;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export async function listFiles(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full, base)));
    else out.push(path.relative(base, full));
  }
  return out.sort();
}

export async function waitFor<T>(
  fn: () => T | Promise<T> | undefined | false,
  timeoutMs = 30_000,
  intervalMs = 50,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
