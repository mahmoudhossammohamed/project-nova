import * as os from 'node:os';
import * as path from 'node:path';
import { storageConfigFromEnv, type StorageConfig } from '@nova/storage';
import { z } from 'zod';

export type Env = Record<string, string | undefined>;

export interface LimitsConfig {
  maxVideoSeconds: number;
  maxVideoBytes: number;
  maxImageBytes: number;
}

export interface FfmpegConfig {
  ffmpegPath: string;
  ffprobePath: string;
  /** x264 preset (`ultrafast` … `veryslow`). */
  preset: string;
  /** 0 = let FFmpeg decide. */
  threads: number;
  /** Hard timeout for one FFmpeg/ffprobe invocation. */
  timeoutMs: number;
}

export interface ApiCallbackConfig {
  baseUrl: string;
  token: string;
  timeoutMs: number;
  retries: number;
  retryBaseDelayMs: number;
  progressThrottleMs: number;
}

export interface WorkerConfig {
  nodeEnv: string;
  logLevel: string;
  redisUrl: string;
  queuePrefix: string;
  videoConcurrency: number;
  storyConcurrency: number;
  tmpDir: string;
  healthPort: number;
  healthHost: string;
  shutdownGraceMs: number;
  limits: LimitsConfig;
  ffmpeg: FfmpegConfig;
  api: ApiCallbackConfig;
  storage: StorageConfig;
}

export class ConfigError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid worker configuration:\n - ${issues.join('\n - ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

const PLACEHOLDER = /change[-_ ]?me|placeholder|example|replace[-_ ]?me|dev-only/i;
const PRESETS = [
  'ultrafast',
  'superfast',
  'veryfast',
  'faster',
  'fast',
  'medium',
  'slow',
  'slower',
  'veryslow',
] as const;

const emptyToUndefined = (v: unknown): unknown =>
  typeof v === 'string' && v.trim() === '' ? undefined : v;
const int = (min: number, max: number) =>
  z.preprocess(emptyToUndefined, z.coerce.number().int().min(min).max(max));
const url = (protocols: string[]) =>
  z
    .string()
    .trim()
    .refine(
      (v) => {
        try {
          return protocols.includes(new URL(v).protocol);
        } catch {
          return false;
        }
      },
      `must be an absolute URL (${protocols.join(', ')})`,
    );

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  REDIS_URL: url(['redis:', 'rediss:']),
  QUEUE_PREFIX: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[A-Za-z0-9:_-]{1,64}$/)
      .default('bull'),
  ),
  WORKER_CONCURRENCY: int(1, 8).default(1),
  WORKER_STORY_CONCURRENCY: int(1, 8).default(1),
  FFMPEG_PATH: z.preprocess(emptyToUndefined, z.string().min(1).default('ffmpeg')),
  FFPROBE_PATH: z.preprocess(emptyToUndefined, z.string().min(1).default('ffprobe')),
  FFMPEG_PRESET: z.preprocess(emptyToUndefined, z.enum(PRESETS).default('veryfast')),
  FFMPEG_THREADS: int(0, 64).default(0),
  FFMPEG_TIMEOUT_SECONDS: int(10, 6 * 3600).default(1800),
  API_INTERNAL_URL: url(['http:', 'https:']),
  INTERNAL_API_TOKEN: z.string().min(1, 'is required'),
  API_CALLBACK_TIMEOUT_MS: int(500, 120_000).default(10_000),
  API_CALLBACK_RETRIES: int(0, 10).default(4),
  API_CALLBACK_RETRY_BASE_MS: int(10, 60_000).default(500),
  PROGRESS_THROTTLE_MS: int(0, 60_000).default(2_000),
  UPLOAD_MAX_VIDEO_SECONDS: int(1, 4 * 3600).default(180),
  UPLOAD_MAX_VIDEO_MB: int(1, 20_000).default(300),
  UPLOAD_MAX_IMAGE_MB: int(1, 1_000).default(10),
  WORKER_TMP_DIR: z.preprocess(emptyToUndefined, z.string().optional()),
  WORKER_HEALTH_PORT: int(0, 65_535).default(3100),
  WORKER_HEALTH_HOST: z.preprocess(emptyToUndefined, z.string().default('0.0.0.0')),
  WORKER_SHUTDOWN_GRACE_SECONDS: int(0, 3600).default(60),
});

/** Parses and validates the environment once at boot; reports every problem at once. */
export function loadConfig(env: Env = process.env, cwd: string = process.cwd()): WorkerConfig {
  const issues: string[] = [];
  const defaulted: Env = { ...env };
  const production = (env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  if (!production) {
    defaulted.API_INTERNAL_URL ??= 'http://localhost:3000';
  }

  const parsed = schema.safeParse(defaulted);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push(`${issue.path.join('.') || 'env'}: ${issue.message}`);
    }
  }

  let storage: StorageConfig | undefined;
  try {
    storage = storageConfigFromEnv(env, { cwd });
  } catch (err) {
    const list = (err as { issues?: string[] }).issues;
    issues.push(...(list ?? [(err as Error).message]).map((m) => `storage: ${m}`));
  }

  if (parsed.success && production) {
    const token = parsed.data.INTERNAL_API_TOKEN;
    if (token.length < 32)
      issues.push('INTERNAL_API_TOKEN: must be at least 32 characters in production');
    if (PLACEHOLDER.test(token)) issues.push('INTERNAL_API_TOKEN: looks like a placeholder value');
  }

  if (issues.length > 0 || !parsed.success || !storage) throw new ConfigError(issues);
  const e = parsed.data;
  return {
    nodeEnv: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
    redisUrl: e.REDIS_URL,
    queuePrefix: e.QUEUE_PREFIX,
    videoConcurrency: e.WORKER_CONCURRENCY,
    storyConcurrency: e.WORKER_STORY_CONCURRENCY,
    tmpDir: path.resolve(cwd, e.WORKER_TMP_DIR ?? path.join(os.tmpdir(), 'nova-worker')),
    healthPort: e.WORKER_HEALTH_PORT,
    healthHost: e.WORKER_HEALTH_HOST,
    shutdownGraceMs: e.WORKER_SHUTDOWN_GRACE_SECONDS * 1000,
    limits: {
      maxVideoSeconds: e.UPLOAD_MAX_VIDEO_SECONDS,
      maxVideoBytes: e.UPLOAD_MAX_VIDEO_MB * 1024 * 1024,
      maxImageBytes: e.UPLOAD_MAX_IMAGE_MB * 1024 * 1024,
    },
    ffmpeg: {
      ffmpegPath: e.FFMPEG_PATH,
      ffprobePath: e.FFPROBE_PATH,
      preset: e.FFMPEG_PRESET,
      threads: e.FFMPEG_THREADS,
      timeoutMs: e.FFMPEG_TIMEOUT_SECONDS * 1000,
    },
    api: {
      baseUrl: e.API_INTERNAL_URL.replace(/\/+$/, ''),
      token: e.INTERNAL_API_TOKEN,
      timeoutMs: e.API_CALLBACK_TIMEOUT_MS,
      retries: e.API_CALLBACK_RETRIES,
      retryBaseDelayMs: e.API_CALLBACK_RETRY_BASE_MS,
      progressThrottleMs: e.PROGRESS_THROTTLE_MS,
    },
    storage,
  };
}
