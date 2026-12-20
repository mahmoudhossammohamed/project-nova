import { z } from 'zod';

/** Values that must never reach production (copied from `.env.example` or obviously weak). */
const PLACEHOLDER_PATTERN = /change-?me|placeholder|dev-only|example|your-secret|insecure/i;

export class EnvError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid admin dashboard configuration:\n - ${problems.join('\n - ')}`);
    this.name = 'EnvError';
  }
}

export interface ServerEnv {
  /** API origin + optional base path, without `/api/v1` and without a trailing slash. */
  apiBaseUrl: string;
  sessionSecret: string;
  isProduction: boolean;
  cookieSecure: boolean;
  idleTimeoutMs: number;
  maxSessionMs: number;
  /** Origins that may serve media (HLS segments, thumbnails) in addition to the API origin. */
  mediaOrigins: string[];
  /** Extra public host names (reverse proxy) accepted by the CSRF origin check. */
  allowedHosts: string[];
  appName: string;
}

const positiveNumber = (fallback: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? fallback : Number(v)))
    .pipe(z.number().positive().finite());

const rawSchema = z.object({
  API_BASE_URL: z.string().min(1, 'API_BASE_URL is required'),
  ADMIN_SESSION_SECRET: z.string().min(1, 'ADMIN_SESSION_SECRET is required'),
  ADMIN_MEDIA_ORIGINS: z.string().optional(),
  ADMIN_ALLOWED_ORIGINS: z.string().optional(),
  ADMIN_COOKIE_SECURE: z.string().optional(),
  ADMIN_IDLE_TIMEOUT_MINUTES: positiveNumber(30),
  ADMIN_SESSION_MAX_HOURS: positiveNumber(12),
  NEXT_PUBLIC_APP_NAME: z.string().optional(),
  NODE_ENV: z.string().optional(),
});

function toOrigin(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

/** Pure validation (testable); throws `EnvError` listing problems without echoing secret values. */
export function parseEnv(source: Record<string, string | undefined>): ServerEnv {
  const parsed = rawSchema.safeParse(source);
  const problems: string[] = [];
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      problems.push(`${issue.path.join('.') || 'env'}: ${issue.message}`);
    }
    throw new EnvError(problems);
  }
  const env = parsed.data;
  const isProduction = env.NODE_ENV === 'production';

  let apiBaseUrl = env.API_BASE_URL.trim().replace(/\/+$/, '');
  if (!toOrigin(apiBaseUrl)) problems.push('API_BASE_URL must be an http(s) URL');
  if (apiBaseUrl.endsWith('/api/v1')) apiBaseUrl = apiBaseUrl.slice(0, -'/api/v1'.length);

  if (env.ADMIN_SESSION_SECRET.length < 32) {
    problems.push('ADMIN_SESSION_SECRET must be at least 32 characters');
  } else if (isProduction && PLACEHOLDER_PATTERN.test(env.ADMIN_SESSION_SECRET)) {
    problems.push('ADMIN_SESSION_SECRET is a placeholder value and must be replaced in production');
  }

  const mediaOrigins: string[] = [];
  for (const raw of (env.ADMIN_MEDIA_ORIGINS ?? '').split(',')) {
    if (!raw.trim()) continue;
    const origin = toOrigin(raw);
    if (origin) mediaOrigins.push(origin);
    else problems.push(`ADMIN_MEDIA_ORIGINS contains an invalid origin: ${raw.trim()}`);
  }

  const allowedHosts: string[] = [];
  for (const raw of (env.ADMIN_ALLOWED_ORIGINS ?? '').split(',')) {
    if (!raw.trim()) continue;
    // Accept either `https://admin.example.com` or a bare `admin.example.com`.
    const origin = toOrigin(raw.includes('://') ? raw : `https://${raw.trim()}`);
    if (origin) allowedHosts.push(new URL(origin).host);
    else problems.push(`ADMIN_ALLOWED_ORIGINS contains an invalid value: ${raw.trim()}`);
  }

  if (problems.length > 0) throw new EnvError(problems);

  return {
    apiBaseUrl,
    sessionSecret: env.ADMIN_SESSION_SECRET,
    isProduction,
    cookieSecure: env.ADMIN_COOKIE_SECURE ? env.ADMIN_COOKIE_SECURE !== 'false' : isProduction,
    idleTimeoutMs: env.ADMIN_IDLE_TIMEOUT_MINUTES * 60_000,
    maxSessionMs: env.ADMIN_SESSION_MAX_HOURS * 3_600_000,
    mediaOrigins,
    allowedHosts,
    appName: env.NEXT_PUBLIC_APP_NAME?.trim() || 'PROJECT_NOVA',
  };
}

let cached: ServerEnv | undefined;

export function getEnv(): ServerEnv {
  cached ??= parseEnv(process.env);
  return cached;
}

export function resetEnvCache(): void {
  cached = undefined;
}

export function apiOrigin(env: ServerEnv): string {
  return toOrigin(env.apiBaseUrl) ?? env.apiBaseUrl;
}
