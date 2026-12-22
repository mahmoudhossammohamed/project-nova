#!/usr/bin/env node
// Regenerates the variable tables of docs/ENVIRONMENT_SETUP.md from the real env schemas:
//   services/api/src/config/env.schema.ts   (zod)   → API
//   services/video-worker/src/config.ts     (zod)   → worker
//   apps/admin/src/lib/env.ts               (zod)   → admin
//   packages/storage/src/env.ts             (reads) → API + worker (storage)
// Names, "required" (no default and not optional) and defaults come from the code; descriptions and the
// secret flag live in META below. A variable that exists in a schema but not in META fails the run, so the docs
// cannot silently drift.
//
//   node scripts/gen-env-docs.mjs            print the tables
//   node scripts/gen-env-docs.mjs --write    replace the block between the BEGIN/END markers in the doc
//   node scripts/gen-env-docs.mjs --check    exit 1 when the doc is out of date (used by check-all / CI)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n');
const DOC = 'docs/ENVIRONMENT_SETUP.md';
const BEGIN = '<!-- BEGIN GENERATED: env tables (node scripts/gen-env-docs.mjs --write) -->';
const END = '<!-- END GENERATED -->';

/** name → [description, secret?, requiredInProduction?]  ("prod" = refused at boot in production when unset) */
const META = {
  NODE_ENV: ['`development` / `test` / `production`; production enables the strict config checks'],
  APP_NAME: ['Product name used in mails, API docs and the admin UI (codename, configurable)'],
  PORT: ['HTTP port of the API'],
  HOST: ['Bind address of the API'],
  LOG_LEVEL: ['pino log level (`silent` in tests, `info` in production by default)'],
  API_PUBLIC_URL: [
    'Public origin of the API; used in links, signed media URLs and mails',
    false,
    'prod',
  ],
  APP_PUBLIC_URL: ['Public web origin used in e-mail links and share URLs', false, 'prod'],
  APP_DEEP_LINK_SCHEME: ['URI scheme of the mobile app (deep links)'],
  TRUST_PROXY: [
    'Express `trust proxy`: `true`, a hop count (`1`) or a subnet list. Set `1` behind Caddy',
  ],
  CORS_ORIGINS: [
    'Comma-separated browser origins allowed by CORS (dev default `http://localhost:3001`); `*` is refused in production',
  ],
  SWAGGER_ENABLED: [
    'Serve Swagger UI at `/api/docs` and the JSON at `/api/docs-json`; disable in production',
  ],
  BODY_LIMIT: ['Maximum JSON body size (`100kb`, `1mb`)'],
  DATABASE_URL: ['PostgreSQL connection string', true, 'prod'],
  DATABASE_POOL_MAX: ['Maximum Prisma pool size per API process'],
  REDIS_URL: [
    'Redis connection string (cache, queues, rate limits, presence, Socket.IO adapter)',
    true,
    'prod',
  ],
  QUEUE_PREFIX: ['BullMQ key prefix; API and worker must use the same value'],
  JWT_ACCESS_SECRET: ['HMAC secret of access tokens (≥ 32 chars, random)', true, 'prod'],
  JWT_ACCESS_SECRET_PREVIOUS: [
    'Comma-separated verify-only secrets of retired signing keys (rotation window; remove after one access-token lifetime)',
    true,
  ],
  DATA_ENCRYPTION_KEYS: [
    'Field-encryption keys `<id>:<base64 32 bytes>` (comma separated). The first key encrypts, every key decrypts (rotation)',
    true,
    'prod',
  ],
  DATA_BLIND_INDEX_KEY: [
    'HMAC key of the blind indexes (phone-number uniqueness). Never rotate without re-indexing (≥ 32 chars)',
    true,
    'prod',
  ],
  AUTH_REQUIRE_VERIFIED_EMAIL: [
    'New accounts are `PENDING_VERIFICATION` (read-only) until the e-mail address is confirmed',
  ],
  STAFF_REQUIRE_MFA: [
    'Staff roles need an enrolled TOTP factor for `/admin` routes. Unset = on in production, off elsewhere',
  ],
  MFA_ISSUER: ['Issuer name shown in authenticator apps (defaults to `APP_NAME`)'],
  SECURITY_NEW_DEVICE_ALERTS: [
    'E-mail the owner when a sign-in comes from a never-seen device/network',
  ],
  AUDIT_LOG_RETENTION_DAYS: [
    'Audit-log (and security-event) retention in days; `0` keeps everything',
  ],
  SMS_PROVIDER: [
    '`console` (dev/test) or `twilio`. Unset in production = phone verification disabled; `console` is refused in production',
  ],
  TWILIO_ACCOUNT_SID: ['Twilio account SID (when `SMS_PROVIDER=twilio`)'],
  TWILIO_AUTH_TOKEN: ['Twilio auth token (when `SMS_PROVIDER=twilio`)', true],
  TWILIO_FROM: ['Sender number or Messaging Service SID (`MG…`)'],
  PHONE_OTP_TTL_MINUTES: ['Lifetime of a phone verification code'],
  PHONE_OTP_MAX_ATTEMPTS: ['Wrong guesses allowed per code'],
  PHONE_OTP_RESEND_SECONDS: ['Minimum time between two codes for one user'],
  PHONE_OTP_MAX_SENDS_PER_HOUR: ['Codes one user may request per hour'],
  OAUTH_GOOGLE_CLIENT_IDS: [
    'Comma-separated Google OAuth client ids (ID-token audiences); enables Google sign-in',
  ],
  OAUTH_APPLE_CLIENT_IDS: [
    'Comma-separated Apple service/bundle ids (ID-token audiences); enables Sign in with Apple',
  ],
  OAUTH_OIDC_ISSUER: [
    'Issuer URL of a generic OpenID Connect provider (discovery is used for the JWKS)',
  ],
  OAUTH_OIDC_CLIENT_IDS: ['Client ids (audiences) accepted from the generic OIDC provider'],
  VERIFICATION_VALIDITY_DAYS: ['Days an approved verification stays valid (`0` = never expires)'],
  VERIFICATION_EVIDENCE_RETENTION_DAYS: [
    'Days after the decision that uploaded verification documents are deleted',
  ],
  VERIFICATION_APPEAL_WINDOW_DAYS: ['Days a rejected verification request can be appealed'],
  MALWARE_SCAN_PROVIDER: [
    '`clamav` (scan completed uploads with a clamd daemon, fail closed) or `none`. Must be set explicitly in production',
    false,
    'prod',
  ],
  CLAMAV_HOST: ['Host of the clamd daemon'],
  CLAMAV_PORT: ['TCP port of the clamd daemon'],
  CLAMAV_TIMEOUT_MS: [
    'Per-scan timeout; a timeout counts as "not scanned" and the upload is refused',
  ],
  JWT_ACCESS_TTL: ['Access-token lifetime (`15m`, `1h`)'],
  REFRESH_TOKEN_TTL_DAYS: ['Refresh-token lifetime in days'],
  INTERNAL_API_TOKEN: [
    'Shared secret of worker → API callbacks (`/api/v1/internal/*`); must differ from the JWT secret',
    true,
    'prod',
  ],
  MEDIA_SIGNING_SECRET: [
    'HMAC secret for local-storage signed URLs; must differ from the other secrets',
    true,
    'prod',
  ],
  MEDIA_URL_TTL_SECONDS: ['Lifetime of signed read URLs for private media'],
  ARGON2_MEMORY_KIB: ['Argon2id memory cost'],
  ARGON2_TIME_COST: ['Argon2id iterations'],
  ARGON2_PARALLELISM: ['Argon2id lanes'],
  LOGIN_MAX_FAILED_ATTEMPTS: ['Failed logins before the account/IP is temporarily locked'],
  LOGIN_FAILURE_WINDOW_SECONDS: ['Window of the failed-login counter and lock'],
  EMAIL_VERIFICATION_TTL_HOURS: ['Validity of e-mail verification tokens'],
  PASSWORD_RESET_TTL_MINUTES: ['Validity of password-reset tokens'],
  REGISTRATION_OPEN: [
    'Bootstrap value of the `registration` feature flag (the flag in `AppSetting` wins once set)',
  ],
  MAIL_PROVIDER: [
    '`console` (dev; writes to the log / outbox) or `smtp`. Production requires `smtp`',
    false,
    'prod',
  ],
  MAIL_FROM: ['From header of outgoing mail'],
  MAIL_OUTBOX_DIR: ['Dev only: directory where the console provider stores `.eml` files'],
  SMTP_HOST: ['SMTP server (required when `MAIL_PROVIDER=smtp`)'],
  SMTP_PORT: ['SMTP port'],
  SMTP_USER: ['SMTP user', true],
  SMTP_PASSWORD: ['SMTP password', true],
  SMTP_SECURE: ['Implicit TLS (port 465). `false` uses STARTTLS'],
  ACCOUNT_DELETION_GRACE_DAYS: ['Days between a deletion request and the irreversible purge'],
  UPLOAD_MAX_VIDEO_MB: ['Maximum video upload size (API validation and worker limit)'],
  UPLOAD_MAX_VIDEO_SECONDS: ['Maximum video duration (also the trim limit)'],
  UPLOAD_MAX_IMAGE_MB: ['Maximum image upload size'],
  THROTTLE_TTL_SECONDS: ['Default rate-limit window'],
  THROTTLE_LIMIT: ['Default requests per window and client'],
  THROTTLE_AUTH_TTL_SECONDS: ['Window for `/auth/*` endpoints'],
  THROTTLE_AUTH_LIMIT: ['Requests per window for `/auth/*`'],
  THROTTLE_SENSITIVE_TTL_SECONDS: [
    'Window for sensitive actions (password reset, e-mail verification)',
  ],
  THROTTLE_SENSITIVE_LIMIT: ['Requests per window for sensitive actions'],
  THROTTLE_REPORT_TTL_SECONDS: ['Window for user reports'],
  THROTTLE_REPORT_LIMIT: ['Reports per window and user'],
  THROTTLE_EVENTS_TTL_SECONDS: ['Window for `POST /events`'],
  THROTTLE_EVENTS_LIMIT: ['`POST /events` requests per window and user (per IP when anonymous)'],
  NOTIFY_FOLLOWERS_ON_PUBLISH: ['Notify followers when a video becomes public'],
  MAINTENANCE_ENABLED: [
    'Run the repeatable maintenance jobs (purge, cleanup). Keep exactly one effective scheduler per deployment',
  ],
  MAIL_QUEUE_ENABLED: ['Send mail through the BullMQ `mail` queue'],
  PUSH_QUEUE_ENABLED: ['Send push notifications through the BullMQ `push` queue'],
  PRIVACY_POLICY_URL: ['Privacy-policy URL served by `GET /config` (store requirement)'],
  TERMS_OF_SERVICE_URL: ['Terms URL served by `GET /config`'],
  ANDROID_APP_ID: ['Android application id (assetlinks.json)'],
  ANDROID_SHA256_CERT_FINGERPRINTS: [
    'Comma-separated signing-certificate fingerprints (assetlinks.json)',
  ],
  IOS_TEAM_ID: ['Apple team id (apple-app-site-association)'],
  IOS_BUNDLE_ID: ['iOS bundle id'],
  ANDROID_STORE_URL: ['Play Store URL used by share/landing pages'],
  IOS_STORE_URL: ['App Store URL used by share/landing pages'],
  FCM_SERVICE_ACCOUNT_JSON: [
    'Firebase service-account JSON (inline) for push; unset disables push delivery',
    true,
  ],
  FCM_SERVICE_ACCOUNT_PATH: [
    'Path to the service-account JSON file (alternative to the inline value)',
    true,
  ],
  METRICS_ENABLED: ['Expose the Prometheus endpoint `GET /metrics` (404 when disabled)'],
  METRICS_TOKEN: ['Bearer token accepted by `/metrics` (≥ 32 chars in production)', true],
  METRICS_ALLOWED_IPS: ['Comma-separated IPs/CIDRs allowed to scrape `/metrics` without a token'],

  STORAGE_PROVIDER: [
    '`local` or `s3`. Production requires an explicit value (`s3` recommended)',
    false,
    'prod',
  ],
  STORAGE_LOCAL_DIR: ['Root directory of the local provider (API and worker must share it)'],
  STORAGE_ALLOW_LOCAL_IN_PRODUCTION: [
    'Acknowledge the single-node limitation of the local provider in production',
  ],
  S3_BUCKET: ['Bucket name (s3 provider)'],
  S3_REGION: ['Bucket region'],
  S3_ENDPOINT: ['Custom endpoint for S3-compatible stores (MinIO, SeaweedFS, R2, …)'],
  S3_FORCE_PATH_STYLE: ['Use path-style URLs (required by most self-hosted stores)'],
  S3_ACCESS_KEY_ID: ['S3 access key id', true],
  S3_SECRET_ACCESS_KEY: ['S3 secret access key', true],
  CDN_BASE_URL: [
    'Public origin that serves public keys (CDN); default is the API media route / bucket URL',
  ],

  API_INTERNAL_URL: ['Base URL of the API as seen by the worker (e.g. `http://api:3000`)'],
  WORKER_CONCURRENCY: ['Parallel video jobs per worker process (each runs FFmpeg)'],
  WORKER_STORY_CONCURRENCY: ['Parallel story jobs per worker process'],
  FFMPEG_PATH: ['`ffmpeg` binary'],
  FFPROBE_PATH: ['`ffprobe` binary'],
  FFMPEG_PRESET: ['x264 preset: speed vs. size trade-off'],
  FFMPEG_THREADS: ['FFmpeg threads (`0` = auto)'],
  FFMPEG_TIMEOUT_SECONDS: ['Kill an FFmpeg process after this many seconds'],
  API_CALLBACK_TIMEOUT_MS: ['Timeout of one callback request to the API'],
  API_CALLBACK_RETRIES: ['Retries of failed callbacks'],
  API_CALLBACK_RETRY_BASE_MS: ['Base of the exponential back-off between callback retries'],
  PROGRESS_THROTTLE_MS: ['Minimum interval between progress callbacks'],
  WORKER_TMP_DIR: [
    'Scratch directory for downloads and renditions (needs several × the upload size)',
  ],
  WORKER_HEALTH_PORT: ['Port of the worker `/health` endpoint (`0` disables it)'],
  WORKER_HEALTH_HOST: ['Bind address of the worker health endpoint'],
  WORKER_SHUTDOWN_GRACE_SECONDS: [
    'Time a worker waits for running jobs on SIGTERM; keep `stop_grace_period` larger',
  ],

  API_BASE_URL: ['API origin used server-side by the admin BFF (no `/api/v1`)', false, 'prod'],
  ADMIN_SESSION_SECRET: ['Key that seals the admin session cookie (≥ 32 chars)', true, 'prod'],
  ADMIN_MEDIA_ORIGINS: ['Extra origins allowed for media in the admin CSP (CDN, bucket)'],
  ADMIN_ALLOWED_ORIGINS: [
    'Extra public hosts accepted by the CSRF origin check (reverse proxy host names)',
  ],
  ADMIN_COOKIE_SECURE: ['`Secure` cookie flag (default `true` in production, `false` otherwise)'],
  ADMIN_IDLE_TIMEOUT_MINUTES: ['Idle session timeout'],
  ADMIN_SESSION_MAX_HOURS: ['Absolute session lifetime'],
  NEXT_PUBLIC_APP_NAME: ['Product name shown in the admin UI (build-time)'],
};

/** Variables that are only read outside the zod schemas (seed script, Compose helpers). */
const EXTRA = [
  [
    'API',
    'SEED_ADMIN_EMAIL',
    'optional',
    'Seed: e-mail of the SUPER_ADMIN created by `npm run prisma:seed`',
    false,
  ],
  [
    'API',
    'SEED_ADMIN_PASSWORD',
    'optional',
    'Seed: password of that admin (weak/placeholder refused in production)',
    true,
  ],
  ['API', 'SEED_ADMIN_USERNAME', 'optional', 'Seed: username of that admin', false],
  [
    'API',
    'TEST_DATABASE_URL',
    'optional',
    'e2e: database URL; its name must end in `_test`',
    false,
  ],
  ['API', 'TEST_REDIS_URL', 'optional', 'e2e: Redis URL', false],
];

function entries(file, anchor) {
  const src = read(file);
  const start = src.indexOf(anchor);
  if (start < 0) throw new Error(`${file}: anchor ${anchor} not found`);
  const body = src.slice(start);
  const end = body.search(/^\}\);/m);
  const block = body.slice(0, end);
  const out = [];
  let current = null;
  for (const line of block.split('\n')) {
    const m = /^ {2}([A-Z][A-Z0-9_]+):\s?(.*)$/.exec(line);
    if (m) {
      current = { name: m[1], expr: m[2] };
      out.push(current);
    } else if (current && /^ {4}/.test(line)) {
      current.expr += ` ${line.trim()}`;
    }
  }
  return out;
}

function describe(expr) {
  const def = /\.default\(([^()]*(?:\([^()]*\))?[^()]*)\)/.exec(expr);
  const optional = /\.optional\(\)/.test(expr);
  const fn = /positiveNumber\((\d+)\)/.exec(expr);
  if (fn) return { required: false, def: fn[1] };
  if (def)
    return {
      required: false,
      def: /^[\d_]+$/.test(def[1]) ? def[1].replace(/_/g, '') : def[1].replace(/^'|'$/g, ''),
    };
  return optional ? { required: false, def: '–' } : { required: true, def: '–' };
}

const rows = [];
function add(component, list) {
  for (const { name, expr } of list) {
    const meta = META[name];
    if (!meta)
      throw new Error(`${name} (${component}) is missing from META in scripts/gen-env-docs.mjs`);
    const d = describe(expr);
    rows.push({
      component,
      name,
      ...d,
      desc: meta[0],
      secret: Boolean(meta[1]),
      prod: meta[2] === 'prod',
    });
  }
}
add('API', entries('services/api/src/config/env.schema.ts', 'const envSchema = z.object({'));
add('Worker', entries('services/video-worker/src/config.ts', 'const schema = z.object({'));
add('Admin', entries('apps/admin/src/lib/env.ts', 'const rawSchema = z.object({'));
for (const name of [
  'STORAGE_PROVIDER',
  'STORAGE_LOCAL_DIR',
  'STORAGE_ALLOW_LOCAL_IN_PRODUCTION',
  'S3_BUCKET',
  'S3_REGION',
  'S3_ENDPOINT',
  'S3_FORCE_PATH_STYLE',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'CDN_BASE_URL',
]) {
  const defaults = {
    S3_REGION: 'us-east-1',
    S3_FORCE_PATH_STYLE: 'false',
    STORAGE_ALLOW_LOCAL_IN_PRODUCTION: 'false',
  };
  rows.push({
    component: 'API + Worker',
    name,
    required: false,
    def: defaults[name] ?? '–',
    desc: META[name][0],
    secret: Boolean(META[name][1]),
    prod: META[name][2] === 'prod',
  });
}
for (const [component, name, , desc, secret] of EXTRA) {
  rows.push({ component, name, required: false, def: '–', desc, secret, prod: false });
}

// Variables shared by API and worker appear once per component; merge identical names into one row.
const merged = new Map();
for (const r of rows) {
  const prev = merged.get(r.name);
  if (!prev) merged.set(r.name, { ...r, components: [r.component] });
  else prev.components.push(r.component);
}

const order = ['API + Worker', 'API', 'Worker', 'Admin'];
const sections = [
  ['API (`services/api`) and shared', (r) => r.components[0].startsWith('API')],
  ['Video worker (`services/video-worker`)', (r) => r.components[0] === 'Worker'],
  ['Admin dashboard (`apps/admin`)', (r) => r.components[0] === 'Admin'],
];
void order;

const cell = (s) => String(s).replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
let md = '';
for (const [title, pick] of sections) {
  md += `### ${title}\n\n| Variable | Required | Default | Used by | Secret | Description |\n| --- | --- | --- | --- | --- | --- |\n`;
  for (const r of [...merged.values()].filter(pick)) {
    const usedBy = [...new Set(r.components)].join(', ');
    const required = r.required ? 'yes' : r.prod ? 'production' : 'no';
    md += `| \`${r.name}\` | ${required} | ${r.def === '–' ? '–' : `\`${cell(r.def)}\``} | ${usedBy} | ${r.secret ? '**yes**' : 'no'} | ${cell(r.desc)} |\n`;
  }
  md += '\n';
}
const generated = `${BEGIN}\n\n${md.trimEnd()}\n\n${END}`;

const mode = process.argv[2];
if (!mode) {
  process.stdout.write(`${generated}\n`);
} else {
  const doc = read(DOC);
  const a = doc.indexOf(BEGIN);
  const b = doc.indexOf(END);
  if (a < 0 || b < 0) throw new Error(`${DOC}: markers not found`);
  const next = doc.slice(0, a) + generated + doc.slice(b + END.length);
  if (mode === '--write') {
    writeFileSync(join(root, DOC), next);
    console.log(`${DOC} updated (${merged.size} variables)`);
  } else if (mode === '--check') {
    if (next !== doc) {
      console.error(
        `${DOC} is out of date: run node scripts/gen-env-docs.mjs --write (then prettier)`,
      );
      process.exit(1);
    }
    console.log(`${DOC} is up to date`);
  }
}
