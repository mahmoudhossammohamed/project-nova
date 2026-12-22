import { z } from 'zod';
import { DEV_MEDIA_SIGNING_SECRET } from '@nova/storage';
import { parseDuration } from './duration';
import type { AppConfig } from './app-config';

export const DEV_DATABASE_URL = 'postgresql://nova:nova@localhost:5432/nova_api_dev';
export const DEV_REDIS_URL = 'redis://localhost:6379/1';
export const DEV_JWT_ACCESS_SECRET = 'dev-only-access-secret-do-not-use-in-production';
export const DEV_INTERNAL_API_TOKEN = 'dev-only-internal-token-do-not-use-in-production';
/** 32 bytes (base64) – development only; production must configure its own `DATA_ENCRYPTION_KEYS`. */
export const DEV_DATA_ENCRYPTION_KEY_ID = 'dev';
export const DEV_DATA_ENCRYPTION_KEY = Buffer.from('dev-only-field-encryption-key-32b!!')
  .subarray(0, 32)
  .toString('base64');
export const DEV_DATA_BLIND_INDEX_KEY = 'dev-only-blind-index-key-do-not-use-in-production';

const MIN_SECRET_LENGTH_PRODUCTION = 32;
const MIN_SECRET_LENGTH_DEV = 16;
const PLACEHOLDER_SECRET =
  /change[-_ ]?me|placeholder|example|replace[-_ ]?me|dev-only|your[-_ ]secret/i;
const EMAIL_LIKE = /^(.+)@(.+)$/;

export class ConfigValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigValidationError';
  }
}

const httpUrl = z
  .string()
  .trim()
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'must be an absolute http(s) URL')
  .transform((v) => v.replace(/\/+$/, ''));

const csv = z.string().transform((v) =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

const positiveInt = (min = 1, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().min(min).max(max);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_NAME: z.string().trim().min(1).max(64).default('PROJECT_NOVA'),
  PORT: positiveInt(1, 65535).default(3000),
  HOST: z.string().trim().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
  API_PUBLIC_URL: httpUrl.optional(),
  APP_PUBLIC_URL: httpUrl.optional(),
  APP_DEEP_LINK_SCHEME: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9+.-]*$/, 'must be a lowercase URI scheme')
    .default('nova'),
  TRUST_PROXY: z.string().trim().default('false'),
  CORS_ORIGINS: csv.optional(),
  SWAGGER_ENABLED: z.stringbool().default(true),
  BODY_LIMIT: z
    .string()
    .trim()
    .regex(/^\d+(b|kb|mb)$/i, 'must look like 100kb or 1mb')
    .default('1mb'),

  DATABASE_URL: z
    .string()
    .trim()
    .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL')
    .optional(),
  DATABASE_POOL_MAX: positiveInt(1, 200).default(10),
  REDIS_URL: z
    .string()
    .trim()
    .regex(/^rediss?:\/\//, 'must be a redis:// or rediss:// URL')
    .optional(),
  QUEUE_PREFIX: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9:_-]{1,64}$/, 'must be 1-64 characters of A-Z a-z 0-9 : _ -')
    .default('bull'),

  JWT_ACCESS_SECRET: z.string().trim().optional(),
  /** Verify-only secrets of retired signing keys (key rotation window, see docs/security/TOKEN_LIFECYCLE.md). */
  JWT_ACCESS_SECRET_PREVIOUS: csv.optional(),
  JWT_ACCESS_TTL: z.string().trim().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: positiveInt(1, 365).default(30),
  INTERNAL_API_TOKEN: z.string().trim().optional(),
  MEDIA_SIGNING_SECRET: z.string().trim().optional(),
  MEDIA_URL_TTL_SECONDS: positiveInt(30, 86_400).default(600),

  /** Field encryption keys `id:base64(32 bytes)`; the FIRST entry encrypts, all entries decrypt. */
  DATA_ENCRYPTION_KEYS: csv.optional(),
  /** HMAC key of the blind indexes (phone uniqueness). Never rotate without re-indexing. */
  DATA_BLIND_INDEX_KEY: z.string().trim().optional(),

  ARGON2_MEMORY_KIB: positiveInt(1024, 4_194_304).default(19_456),
  ARGON2_TIME_COST: positiveInt(1, 20).default(2),
  ARGON2_PARALLELISM: positiveInt(1, 16).default(1),
  LOGIN_MAX_FAILED_ATTEMPTS: positiveInt(1, 1000).default(5),
  LOGIN_FAILURE_WINDOW_SECONDS: positiveInt(10, 86_400).default(900),
  EMAIL_VERIFICATION_TTL_HOURS: positiveInt(1, 168).default(24),
  PASSWORD_RESET_TTL_MINUTES: positiveInt(5, 1440).default(60),
  REGISTRATION_OPEN: z.stringbool().optional(),
  /** New accounts stay PENDING_VERIFICATION (read-only) until the e-mail address is confirmed. */
  AUTH_REQUIRE_VERIFIED_EMAIL: z.stringbool().default(false),
  /** Staff roles need an enrolled TOTP factor to use permission-protected routes. Default: on in production. */
  STAFF_REQUIRE_MFA: z.stringbool().optional(),
  MFA_ISSUER: z.string().trim().min(1).max(64).optional(),
  /** E-mail the user when a sign-in comes from a device/IP never seen for the account. */
  SECURITY_NEW_DEVICE_ALERTS: z.stringbool().default(true),

  SMS_PROVIDER: z.enum(['console', 'twilio']).optional(),
  TWILIO_ACCOUNT_SID: z.string().trim().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM: z.string().trim().optional(),
  PHONE_OTP_TTL_MINUTES: positiveInt(1, 60).default(10),
  PHONE_OTP_MAX_ATTEMPTS: positiveInt(1, 20).default(5),
  PHONE_OTP_RESEND_SECONDS: positiveInt(10, 3600).default(60),
  PHONE_OTP_MAX_SENDS_PER_HOUR: positiveInt(1, 50).default(5),

  /** OpenID Connect social login: a provider is enabled when it has at least one client id (= ID-token audience). */
  OAUTH_GOOGLE_CLIENT_IDS: csv.optional(),
  OAUTH_APPLE_CLIENT_IDS: csv.optional(),
  OAUTH_OIDC_ISSUER: httpUrl.optional(),
  OAUTH_OIDC_CLIENT_IDS: csv.optional(),

  VERIFICATION_VALIDITY_DAYS: positiveInt(0, 3650).default(365),
  VERIFICATION_EVIDENCE_RETENTION_DAYS: positiveInt(1, 3650).default(30),
  VERIFICATION_APPEAL_WINDOW_DAYS: positiveInt(1, 365).default(30),

  /** Antivirus scan of completed uploads: `none` (default in dev) or a ClamAV daemon (`clamd` TCP). */
  MALWARE_SCAN_PROVIDER: z.enum(['none', 'clamav']).optional(),
  CLAMAV_HOST: z.string().trim().default('localhost'),
  CLAMAV_PORT: positiveInt(1, 65535).default(3310),
  CLAMAV_TIMEOUT_MS: positiveInt(1000, 600_000).default(30_000),

  MAIL_PROVIDER: z.enum(['console', 'smtp']).optional(),
  MAIL_FROM: z.string().trim().min(3).default('PROJECT_NOVA <no-reply@nova.local>'),
  MAIL_OUTBOX_DIR: z.string().trim().optional(),
  SMTP_HOST: z.string().trim().optional(),
  SMTP_PORT: positiveInt(1, 65535).default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_SECURE: z.stringbool().default(false),

  ACCOUNT_DELETION_GRACE_DAYS: positiveInt(0, 365).default(14),
  /** Audit-log retention in days (security events included); `0` keeps them forever. */
  AUDIT_LOG_RETENTION_DAYS: positiveInt(0, 3650).default(730),
  UPLOAD_MAX_VIDEO_MB: positiveInt(1, 10_240).default(300),
  UPLOAD_MAX_VIDEO_SECONDS: positiveInt(1, 36_000).default(180),
  UPLOAD_MAX_IMAGE_MB: positiveInt(1, 1000).default(10),

  THROTTLE_TTL_SECONDS: positiveInt(1, 86_400).default(60),
  THROTTLE_LIMIT: positiveInt(1, 1_000_000).default(120),
  THROTTLE_AUTH_TTL_SECONDS: positiveInt(1, 86_400).default(60),
  THROTTLE_AUTH_LIMIT: positiveInt(1, 1_000_000).default(20),
  THROTTLE_SENSITIVE_TTL_SECONDS: positiveInt(1, 86_400).default(3600),
  THROTTLE_SENSITIVE_LIMIT: positiveInt(1, 1_000_000).default(10),
  THROTTLE_REPORT_TTL_SECONDS: positiveInt(1, 86_400).default(3600),
  THROTTLE_REPORT_LIMIT: positiveInt(1, 1_000_000).default(30),
  THROTTLE_EVENTS_TTL_SECONDS: positiveInt(1, 86_400).default(60),
  THROTTLE_EVENTS_LIMIT: positiveInt(1, 1_000_000).default(60),

  /** Notify followers (in-app/push, per their `followers` preferences) when a video goes public. */
  NOTIFY_FOLLOWERS_ON_PUBLISH: z.stringbool().default(true),
  MAINTENANCE_ENABLED: z.stringbool().default(true),
  MAIL_QUEUE_ENABLED: z.stringbool().default(true),
  PUSH_QUEUE_ENABLED: z.stringbool().default(true),

  PRIVACY_POLICY_URL: httpUrl.optional(),
  TERMS_OF_SERVICE_URL: httpUrl.optional(),
  ANDROID_APP_ID: z.string().trim().optional(),
  ANDROID_SHA256_CERT_FINGERPRINTS: csv.optional(),
  IOS_TEAM_ID: z.string().trim().optional(),
  IOS_BUNDLE_ID: z.string().trim().optional(),
  ANDROID_STORE_URL: httpUrl.optional(),
  IOS_STORE_URL: httpUrl.optional(),
  FCM_SERVICE_ACCOUNT_JSON: z.string().optional(),
  FCM_SERVICE_ACCOUNT_PATH: z.string().trim().optional(),

  METRICS_ENABLED: z.stringbool().default(false),
  METRICS_TOKEN: z.string().trim().optional(),
  METRICS_ALLOWED_IPS: csv.optional(),
});

type RawEnv = Record<string, string | undefined>;

function parseTrustProxy(raw: string): boolean | number | string {
  const v = raw.trim();
  if (/^(true|1|yes)$/i.test(v)) return true;
  if (/^(false|0|no|)$/i.test(v)) return false;
  if (/^\d+$/.test(v)) return Number(v);
  return v; // express "trust proxy" subnet list / keyword (loopback, uniquelocal, 10.0.0.0/8 …)
}

function checkSecret(
  name: string,
  value: string | undefined,
  production: boolean,
  issues: string[],
): void {
  if (!value) return;
  if (production) {
    if (value.length < MIN_SECRET_LENGTH_PRODUCTION) {
      issues.push(
        `${name} must be at least ${MIN_SECRET_LENGTH_PRODUCTION} characters in production`,
      );
    }
    if (PLACEHOLDER_SECRET.test(value)) {
      issues.push(`${name} looks like a placeholder/dev value; set a random secret`);
    }
  } else if (value.length < MIN_SECRET_LENGTH_DEV) {
    issues.push(`${name} must be at least ${MIN_SECRET_LENGTH_DEV} characters`);
  }
}

/**
 * Validates the raw environment and returns the typed configuration.
 * Throws `ConfigValidationError` listing **all** problems (fail fast at boot).
 * Production additionally refuses missing/dev-default/short secrets and permissive settings.
 */
export function parseConfig(source: RawEnv = process.env): AppConfig {
  const cleaned: RawEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value.trim() !== '') cleaned[key] = value;
  }

  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    throw new ConfigValidationError(
      parsed.error.issues.map((i) => `${i.path.join('.') || 'env'}: ${i.message}`),
    );
  }
  const env = parsed.data;
  const issues: string[] = [];
  const production = env.NODE_ENV === 'production';

  if (production) {
    if (!env.DATABASE_URL) issues.push('DATABASE_URL is required in production');
    if (!env.REDIS_URL) issues.push('REDIS_URL is required in production');
    if (!env.API_PUBLIC_URL) issues.push('API_PUBLIC_URL is required in production');
    if (!env.APP_PUBLIC_URL) issues.push('APP_PUBLIC_URL is required in production');
    if (!env.JWT_ACCESS_SECRET) issues.push('JWT_ACCESS_SECRET is required in production');
    if (!env.INTERNAL_API_TOKEN) issues.push('INTERNAL_API_TOKEN is required in production');
    if (!env.MEDIA_SIGNING_SECRET) issues.push('MEDIA_SIGNING_SECRET is required in production');
    if (!env.MAIL_PROVIDER) issues.push('MAIL_PROVIDER is required in production ("smtp")');
    if (env.MAIL_PROVIDER === 'console') {
      issues.push('MAIL_PROVIDER=console is not allowed in production; use smtp');
    }
    if (env.CORS_ORIGINS?.includes('*')) {
      issues.push('CORS_ORIGINS must be an explicit allow-list in production (no "*")');
    }
    if (env.INTERNAL_API_TOKEN && env.INTERNAL_API_TOKEN === env.JWT_ACCESS_SECRET) {
      issues.push('INTERNAL_API_TOKEN must differ from JWT_ACCESS_SECRET');
    }
    if (env.ARGON2_MEMORY_KIB < 19_456 || env.ARGON2_TIME_COST < 2) {
      issues.push(
        'ARGON2_MEMORY_KIB/ARGON2_TIME_COST are below the OWASP minimum (19456 KiB, t=2)',
      );
    }
  }
  checkSecret('JWT_ACCESS_SECRET', env.JWT_ACCESS_SECRET, production, issues);
  for (const previous of env.JWT_ACCESS_SECRET_PREVIOUS ?? []) {
    checkSecret('JWT_ACCESS_SECRET_PREVIOUS', previous, production, issues);
    if (previous === env.JWT_ACCESS_SECRET) {
      issues.push('JWT_ACCESS_SECRET_PREVIOUS must not contain the active JWT_ACCESS_SECRET');
    }
  }
  checkSecret('DATA_BLIND_INDEX_KEY', env.DATA_BLIND_INDEX_KEY, production, issues);
  const encryptionKeys = parseEncryptionKeys(env.DATA_ENCRYPTION_KEYS ?? [], issues);
  if (production) {
    if (!env.DATA_ENCRYPTION_KEYS?.length)
      issues.push('DATA_ENCRYPTION_KEYS is required in production');
    if (!env.DATA_BLIND_INDEX_KEY) issues.push('DATA_BLIND_INDEX_KEY is required in production');
    if (env.SMS_PROVIDER === 'console') {
      issues.push(
        'SMS_PROVIDER=console is not allowed in production; use twilio (or leave unset to disable phone verification)',
      );
    }
    if (!env.MALWARE_SCAN_PROVIDER) {
      issues.push(
        'MALWARE_SCAN_PROVIDER must be set explicitly in production ("clamav" recommended, "none" to opt out)',
      );
    }
  }
  if (
    env.SMS_PROVIDER === 'twilio' &&
    !(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM)
  ) {
    issues.push(
      'TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM are required when SMS_PROVIDER=twilio',
    );
  }
  if (env.OAUTH_OIDC_ISSUER && !env.OAUTH_OIDC_CLIENT_IDS?.length) {
    issues.push('OAUTH_OIDC_CLIENT_IDS is required when OAUTH_OIDC_ISSUER is set');
  }
  if (production && env.OAUTH_OIDC_ISSUER && !env.OAUTH_OIDC_ISSUER.startsWith('https://')) {
    issues.push('OAUTH_OIDC_ISSUER must use https in production');
  }
  checkSecret('INTERNAL_API_TOKEN', env.INTERNAL_API_TOKEN, production, issues);
  checkSecret('MEDIA_SIGNING_SECRET', env.MEDIA_SIGNING_SECRET, production, issues);
  if (env.METRICS_TOKEN) checkSecret('METRICS_TOKEN', env.METRICS_TOKEN, production, issues);
  if (env.METRICS_ENABLED && !env.METRICS_TOKEN && !env.METRICS_ALLOWED_IPS?.length) {
    issues.push('METRICS_ENABLED=true requires METRICS_TOKEN and/or METRICS_ALLOWED_IPS');
  }

  if (env.MAIL_PROVIDER === 'smtp' && !env.SMTP_HOST) {
    issues.push('SMTP_HOST is required when MAIL_PROVIDER=smtp');
  }
  if (!EMAIL_LIKE.test(extractMailbox(env.MAIL_FROM))) {
    issues.push(
      'MAIL_FROM must contain an email address (e.g. "PROJECT_NOVA <no-reply@example.com>")',
    );
  }

  let accessTtlSeconds = 0;
  try {
    accessTtlSeconds = parseDuration(env.JWT_ACCESS_TTL);
    if (accessTtlSeconds < 60 || accessTtlSeconds > 24 * 3600) {
      issues.push('JWT_ACCESS_TTL must be between 1m and 24h');
    }
  } catch (err) {
    issues.push(`JWT_ACCESS_TTL: ${(err as Error).message}`);
  }

  if (issues.length > 0) throw new ConfigValidationError(issues);

  const port = env.PORT;
  const apiPublicUrl = env.API_PUBLIC_URL ?? `http://localhost:${port}`;
  const appPublicUrl = env.APP_PUBLIC_URL ?? apiPublicUrl;

  return {
    env: env.NODE_ENV,
    isProduction: production,
    isTest: env.NODE_ENV === 'test',
    appName: env.APP_NAME,
    port,
    host: env.HOST,
    logLevel: env.LOG_LEVEL ?? (env.NODE_ENV === 'test' ? 'silent' : 'info'),
    apiPublicUrl,
    appPublicUrl,
    deepLinkScheme: env.APP_DEEP_LINK_SCHEME,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    corsOrigins: env.CORS_ORIGINS ?? (production ? [] : ['http://localhost:3001']),
    swaggerEnabled: env.SWAGGER_ENABLED,
    bodyLimit: env.BODY_LIMIT.toLowerCase(),
    database: {
      url: env.DATABASE_URL ?? DEV_DATABASE_URL,
      poolMax: env.DATABASE_POOL_MAX,
    },
    redis: { url: env.REDIS_URL ?? DEV_REDIS_URL, queuePrefix: env.QUEUE_PREFIX },
    jwt: {
      accessSecret: env.JWT_ACCESS_SECRET ?? DEV_JWT_ACCESS_SECRET,
      previousSecrets: env.JWT_ACCESS_SECRET_PREVIOUS ?? [],
      accessTtlSeconds,
      issuer: 'nova-api',
      audience: 'nova-clients',
    },
    encryption: {
      activeKeyId: encryptionKeys[0]?.id ?? DEV_DATA_ENCRYPTION_KEY_ID,
      keys:
        encryptionKeys.length > 0
          ? encryptionKeys
          : [
              {
                id: DEV_DATA_ENCRYPTION_KEY_ID,
                key: Buffer.from(DEV_DATA_ENCRYPTION_KEY, 'base64'),
              },
            ],
      blindIndexKey: env.DATA_BLIND_INDEX_KEY ?? DEV_DATA_BLIND_INDEX_KEY,
    },
    internalApiToken: env.INTERNAL_API_TOKEN ?? DEV_INTERNAL_API_TOKEN,
    mediaSigningSecret: env.MEDIA_SIGNING_SECRET ?? DEV_MEDIA_SIGNING_SECRET,
    mediaUrlTtlSeconds: env.MEDIA_URL_TTL_SECONDS,
    auth: {
      refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
      emailVerificationTtlHours: env.EMAIL_VERIFICATION_TTL_HOURS,
      passwordResetTtlMinutes: env.PASSWORD_RESET_TTL_MINUTES,
      loginMaxFailedAttempts: env.LOGIN_MAX_FAILED_ATTEMPTS,
      loginFailureWindowSeconds: env.LOGIN_FAILURE_WINDOW_SECONDS,
      registrationOpenDefault: env.REGISTRATION_OPEN ?? true,
      requireVerifiedEmail: env.AUTH_REQUIRE_VERIFIED_EMAIL,
      requireMfaForStaff: env.STAFF_REQUIRE_MFA ?? production,
      mfaIssuer: env.MFA_ISSUER ?? env.APP_NAME,
      newDeviceAlerts: env.SECURITY_NEW_DEVICE_ALERTS,
      argon2: {
        memoryCost: env.ARGON2_MEMORY_KIB,
        timeCost: env.ARGON2_TIME_COST,
        parallelism: env.ARGON2_PARALLELISM,
      },
      phone: {
        provider: env.SMS_PROVIDER ?? (production ? null : 'console'),
        twilio: {
          accountSid: env.TWILIO_ACCOUNT_SID ?? null,
          authToken: env.TWILIO_AUTH_TOKEN ?? null,
          from: env.TWILIO_FROM ?? null,
        },
        otpTtlMinutes: env.PHONE_OTP_TTL_MINUTES,
        otpMaxAttempts: env.PHONE_OTP_MAX_ATTEMPTS,
        resendSeconds: env.PHONE_OTP_RESEND_SECONDS,
        maxSendsPerHour: env.PHONE_OTP_MAX_SENDS_PER_HOUR,
      },
      oauth: {
        google: { clientIds: env.OAUTH_GOOGLE_CLIENT_IDS ?? [] },
        apple: { clientIds: env.OAUTH_APPLE_CLIENT_IDS ?? [] },
        oidc: { issuer: env.OAUTH_OIDC_ISSUER ?? null, clientIds: env.OAUTH_OIDC_CLIENT_IDS ?? [] },
      },
    },
    verification: {
      validityDays: env.VERIFICATION_VALIDITY_DAYS,
      evidenceRetentionDays: env.VERIFICATION_EVIDENCE_RETENTION_DAYS,
      appealWindowDays: env.VERIFICATION_APPEAL_WINDOW_DAYS,
    },
    malwareScan: {
      provider: env.MALWARE_SCAN_PROVIDER ?? 'none',
      clamav: { host: env.CLAMAV_HOST, port: env.CLAMAV_PORT, timeoutMs: env.CLAMAV_TIMEOUT_MS },
    },
    mail: {
      provider: env.MAIL_PROVIDER ?? 'console',
      from: env.MAIL_FROM,
      outboxDir: env.MAIL_OUTBOX_DIR,
      queueEnabled: env.MAIL_QUEUE_ENABLED,
      smtp: {
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        user: env.SMTP_USER,
        password: env.SMTP_PASSWORD,
        secure: env.SMTP_SECURE,
      },
    },
    accountDeletionGraceDays: env.ACCOUNT_DELETION_GRACE_DAYS,
    retention: { auditLogDays: env.AUDIT_LOG_RETENTION_DAYS },
    uploads: {
      maxVideoMb: env.UPLOAD_MAX_VIDEO_MB,
      maxVideoSeconds: env.UPLOAD_MAX_VIDEO_SECONDS,
      maxImageMb: env.UPLOAD_MAX_IMAGE_MB,
    },
    throttle: {
      default: { ttlSeconds: env.THROTTLE_TTL_SECONDS, limit: env.THROTTLE_LIMIT },
      auth: { ttlSeconds: env.THROTTLE_AUTH_TTL_SECONDS, limit: env.THROTTLE_AUTH_LIMIT },
      sensitive: {
        ttlSeconds: env.THROTTLE_SENSITIVE_TTL_SECONDS,
        limit: env.THROTTLE_SENSITIVE_LIMIT,
      },
      report: { ttlSeconds: env.THROTTLE_REPORT_TTL_SECONDS, limit: env.THROTTLE_REPORT_LIMIT },
      events: { ttlSeconds: env.THROTTLE_EVENTS_TTL_SECONDS, limit: env.THROTTLE_EVENTS_LIMIT },
    },
    notifyFollowersOnPublish: env.NOTIFY_FOLLOWERS_ON_PUBLISH,
    maintenanceEnabled: env.MAINTENANCE_ENABLED,
    links: {
      privacyPolicyUrl: env.PRIVACY_POLICY_URL ?? null,
      termsOfServiceUrl: env.TERMS_OF_SERVICE_URL ?? null,
    },
    mobile: {
      androidAppId: env.ANDROID_APP_ID ?? null,
      androidSha256CertFingerprints: env.ANDROID_SHA256_CERT_FINGERPRINTS ?? [],
      iosTeamId: env.IOS_TEAM_ID ?? null,
      iosBundleId: env.IOS_BUNDLE_ID ?? null,
      androidStoreUrl: env.ANDROID_STORE_URL ?? null,
      iosStoreUrl: env.IOS_STORE_URL ?? null,
    },
    fcm: {
      serviceAccountJson: env.FCM_SERVICE_ACCOUNT_JSON ?? null,
      serviceAccountPath: env.FCM_SERVICE_ACCOUNT_PATH ?? null,
      queueEnabled: env.PUSH_QUEUE_ENABLED,
    },
    metrics: {
      enabled: env.METRICS_ENABLED,
      token: env.METRICS_TOKEN ?? null,
      allowedIps: env.METRICS_ALLOWED_IPS ?? [],
    },
  };
}

/** Extracts the address from `Name <user@host>` or a bare address. */
export function extractMailbox(from: string): string {
  const match = /<([^>]+)>/.exec(from);
  return (match?.[1] ?? from).trim();
}

/** Parses `id:base64(32 bytes)` entries; problems are appended to `issues`. */
function parseEncryptionKeys(
  entries: string[],
  issues: string[],
): Array<{ id: string; key: Buffer }> {
  const keys: Array<{ id: string; key: Buffer }> = [];
  for (const entry of entries) {
    const separator = entry.indexOf(':');
    const id = separator > 0 ? entry.slice(0, separator) : '';
    const encoded = separator > 0 ? entry.slice(separator + 1) : '';
    if (!/^[A-Za-z0-9_-]{1,16}$/.test(id)) {
      issues.push(
        'DATA_ENCRYPTION_KEYS entries must look like "<id>:<base64 key>" (id: 1-16 of A-Za-z0-9_-)',
      );
      continue;
    }
    const key = Buffer.from(encoded, 'base64');
    if (key.length !== 32) {
      issues.push(`DATA_ENCRYPTION_KEYS key "${id}" must be exactly 32 bytes (base64 encoded)`);
      continue;
    }
    if (keys.some((existing) => existing.id === id)) {
      issues.push(`DATA_ENCRYPTION_KEYS contains the key id "${id}" twice`);
      continue;
    }
    keys.push({ id, key });
  }
  return keys;
}
