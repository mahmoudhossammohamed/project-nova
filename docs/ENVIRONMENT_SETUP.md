# Environment setup

PROJECT_NOVA is configured **only through environment variables**. Every service validates its configuration when it
boots and refuses to start with a message listing _all_ problems (no secret values are echoed).

| Where               | File                                                    | Loaded by                                                                |
| ------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------ |
| Local development   | `.env` (copy of [`.env.example`](../.env.example))      | API (`loadEnvFiles`: `services/api/.env`, then repo `.env`)              |
| Worker (local)      | the same `.env` or `services/video-worker/.env`         | `npm run dev -w @nova/video-worker` (`--env-file-if-exists`)             |
| Admin (local)       | `apps/admin/.env.local` (see `apps/admin/.env.example`) | Next.js                                                                  |
| Production (Docker) | `.env.production` (from `.env.production.example`)      | `docker compose --env-file .env.production -f docker-compose.prod.yml …` |
| Mobile              | `--dart-define=KEY=value` at build time                 | [`apps/mobile/README.md`](../apps/mobile/README.md)                      |

Real environment variables always win over files. `.env*` files are git-ignored except the `*.example` templates,
which contain placeholders only; `scripts/check-secrets.sh` (CI) fails the build when a real-looking secret is
committed.

## Quick start (development)

```bash
cp .env.example .env     # development defaults: local storage, console mail, dev-only secrets
npm install
docker compose up -d --wait postgres redis mailpit
```

The defaults are only valid when `NODE_ENV` is not `production`. Development convenience values (the
`dev-only-…` secrets, local storage, console mail) are **rejected in production**.

## Production rules enforced at boot

The API refuses to start with `NODE_ENV=production` when any of these is violated:

- `DATABASE_URL`, `REDIS_URL`, `API_PUBLIC_URL`, `APP_PUBLIC_URL`, `JWT_ACCESS_SECRET`, `INTERNAL_API_TOKEN` and
  `MEDIA_SIGNING_SECRET` are set; `CORS_ORIGINS` (if set) contains no `*`.
- Secrets are at least 32 characters and are not placeholders (`change-me`, `example`, `replace-me`, `dev-only`, …);
  `INTERNAL_API_TOKEN` differs from `JWT_ACCESS_SECRET` (use three different values anyway).
- `MAIL_PROVIDER=smtp` with `SMTP_HOST` (`console` is refused); Argon2 cost is not below the OWASP minimum;
  `STORAGE_PROVIDER` is explicit (`s3` recommended; `local` needs `STORAGE_ALLOW_LOCAL_IN_PRODUCTION=true`).
- If `METRICS_ENABLED=true`: `METRICS_TOKEN` (≥ 32 chars) and/or `METRICS_ALLOWED_IPS`.

The admin refuses a session secret shorter than 32 characters (or a placeholder in production); the worker requires
`REDIS_URL`, `API_INTERNAL_URL` and `INTERNAL_API_TOKEN`.

Generate secrets with `openssl rand -base64 48` (or `openssl rand -hex 32`).

## Variable reference

Generated from the validation schemas by `node scripts/gen-env-docs.mjs --write` (`--check` runs in
`scripts/check-all.sh` and CI, so this table cannot drift). "Required" means the process cannot start without it;
**production** means it is optional in development but enforced when `NODE_ENV=production`. Variables shared by
API and worker use one row (the worker additionally requires `REDIS_URL`).

<!-- prettier-ignore-start -->
<!-- BEGIN GENERATED: env tables (node scripts/gen-env-docs.mjs --write) -->

### API (`services/api`) and shared

| Variable | Required | Default | Used by | Secret | Description |
| --- | --- | --- | --- | --- | --- |
| `NODE_ENV` | no | `development` | API, Worker, Admin | no | `development` / `test` / `production`; production enables the strict config checks |
| `APP_NAME` | no | `PROJECT_NOVA` | API | no | Product name used in mails, API docs and the admin UI (codename, configurable) |
| `PORT` | no | `3000` | API | no | HTTP port of the API |
| `HOST` | no | `0.0.0.0` | API | no | Bind address of the API |
| `LOG_LEVEL` | no | – | API, Worker | no | pino log level (`silent` in tests, `info` in production by default) |
| `API_PUBLIC_URL` | production | – | API | no | Public origin of the API; used in links, signed media URLs and mails |
| `APP_PUBLIC_URL` | production | – | API | no | Public web origin used in e-mail links and share URLs |
| `APP_DEEP_LINK_SCHEME` | no | `nova` | API | no | URI scheme of the mobile app (deep links) |
| `TRUST_PROXY` | no | `false` | API | no | Express `trust proxy`: `true`, a hop count (`1`) or a subnet list. Set `1` behind Caddy |
| `CORS_ORIGINS` | no | – | API | no | Comma-separated browser origins allowed by CORS (dev default `http://localhost:3001`); `*` is refused in production |
| `SWAGGER_ENABLED` | no | `true` | API | no | Serve Swagger UI at `/api/docs` and the JSON at `/api/docs-json`; disable in production |
| `BODY_LIMIT` | no | `1mb` | API | no | Maximum JSON body size (`100kb`, `1mb`) |
| `DATABASE_URL` | production | – | API | **yes** | PostgreSQL connection string |
| `DATABASE_POOL_MAX` | no | `10` | API | no | Maximum Prisma pool size per API process |
| `REDIS_URL` | production | – | API, Worker | **yes** | Redis connection string (cache, queues, rate limits, presence, Socket.IO adapter) |
| `QUEUE_PREFIX` | no | `bull` | API, Worker | no | BullMQ key prefix; API and worker must use the same value |
| `JWT_ACCESS_SECRET` | production | – | API | **yes** | HMAC secret of access tokens (≥ 32 chars, random) |
| `JWT_ACCESS_SECRET_PREVIOUS` | no | – | API | **yes** | Comma-separated verify-only secrets of retired signing keys (rotation window; remove after one access-token lifetime) |
| `JWT_ACCESS_TTL` | no | `15m` | API | no | Access-token lifetime (`15m`, `1h`) |
| `REFRESH_TOKEN_TTL_DAYS` | no | `30` | API | no | Refresh-token lifetime in days |
| `INTERNAL_API_TOKEN` | production | – | API, Worker | **yes** | Shared secret of worker → API callbacks (`/api/v1/internal/*`); must differ from the JWT secret |
| `MEDIA_SIGNING_SECRET` | production | – | API | **yes** | HMAC secret for local-storage signed URLs; must differ from the other secrets |
| `MEDIA_URL_TTL_SECONDS` | no | `600` | API | no | Lifetime of signed read URLs for private media |
| `DATA_ENCRYPTION_KEYS` | production | – | API | **yes** | Field-encryption keys `<id>:<base64 32 bytes>` (comma separated). The first key encrypts, every key decrypts (rotation) |
| `DATA_BLIND_INDEX_KEY` | production | – | API | **yes** | HMAC key of the blind indexes (phone-number uniqueness). Never rotate without re-indexing (≥ 32 chars) |
| `ARGON2_MEMORY_KIB` | no | `19456` | API | no | Argon2id memory cost |
| `ARGON2_TIME_COST` | no | `2` | API | no | Argon2id iterations |
| `ARGON2_PARALLELISM` | no | `1` | API | no | Argon2id lanes |
| `LOGIN_MAX_FAILED_ATTEMPTS` | no | `5` | API | no | Failed logins before the account/IP is temporarily locked |
| `LOGIN_FAILURE_WINDOW_SECONDS` | no | `900` | API | no | Window of the failed-login counter and lock |
| `EMAIL_VERIFICATION_TTL_HOURS` | no | `24` | API | no | Validity of e-mail verification tokens |
| `PASSWORD_RESET_TTL_MINUTES` | no | `60` | API | no | Validity of password-reset tokens |
| `REGISTRATION_OPEN` | no | – | API | no | Bootstrap value of the `registration` feature flag (the flag in `AppSetting` wins once set) |
| `AUTH_REQUIRE_VERIFIED_EMAIL` | no | `false` | API | no | New accounts are `PENDING_VERIFICATION` (read-only) until the e-mail address is confirmed |
| `STAFF_REQUIRE_MFA` | no | – | API | no | Staff roles need an enrolled TOTP factor for `/admin` routes. Unset = on in production, off elsewhere |
| `MFA_ISSUER` | no | – | API | no | Issuer name shown in authenticator apps (defaults to `APP_NAME`) |
| `SECURITY_NEW_DEVICE_ALERTS` | no | `true` | API | no | E-mail the owner when a sign-in comes from a never-seen device/network |
| `SMS_PROVIDER` | no | – | API | no | `console` (dev/test) or `twilio`. Unset in production = phone verification disabled; `console` is refused in production |
| `TWILIO_ACCOUNT_SID` | no | – | API | no | Twilio account SID (when `SMS_PROVIDER=twilio`) |
| `TWILIO_AUTH_TOKEN` | no | – | API | **yes** | Twilio auth token (when `SMS_PROVIDER=twilio`) |
| `TWILIO_FROM` | no | – | API | no | Sender number or Messaging Service SID (`MG…`) |
| `PHONE_OTP_TTL_MINUTES` | no | `10` | API | no | Lifetime of a phone verification code |
| `PHONE_OTP_MAX_ATTEMPTS` | no | `5` | API | no | Wrong guesses allowed per code |
| `PHONE_OTP_RESEND_SECONDS` | no | `60` | API | no | Minimum time between two codes for one user |
| `PHONE_OTP_MAX_SENDS_PER_HOUR` | no | `5` | API | no | Codes one user may request per hour |
| `OAUTH_GOOGLE_CLIENT_IDS` | no | – | API | no | Comma-separated Google OAuth client ids (ID-token audiences); enables Google sign-in |
| `OAUTH_APPLE_CLIENT_IDS` | no | – | API | no | Comma-separated Apple service/bundle ids (ID-token audiences); enables Sign in with Apple |
| `OAUTH_OIDC_ISSUER` | no | – | API | no | Issuer URL of a generic OpenID Connect provider (discovery is used for the JWKS) |
| `OAUTH_OIDC_CLIENT_IDS` | no | – | API | no | Client ids (audiences) accepted from the generic OIDC provider |
| `VERIFICATION_VALIDITY_DAYS` | no | `365` | API | no | Days an approved verification stays valid (`0` = never expires) |
| `VERIFICATION_EVIDENCE_RETENTION_DAYS` | no | `30` | API | no | Days after the decision that uploaded verification documents are deleted |
| `VERIFICATION_APPEAL_WINDOW_DAYS` | no | `30` | API | no | Days a rejected verification request can be appealed |
| `MALWARE_SCAN_PROVIDER` | production | – | API | no | `clamav` (scan completed uploads with a clamd daemon, fail closed) or `none`. Must be set explicitly in production |
| `CLAMAV_HOST` | no | `localhost` | API | no | Host of the clamd daemon |
| `CLAMAV_PORT` | no | `3310` | API | no | TCP port of the clamd daemon |
| `CLAMAV_TIMEOUT_MS` | no | `30000` | API | no | Per-scan timeout; a timeout counts as "not scanned" and the upload is refused |
| `MAIL_PROVIDER` | production | – | API | no | `console` (dev; writes to the log / outbox) or `smtp`. Production requires `smtp` |
| `MAIL_FROM` | no | `PROJECT_NOVA <no-reply@nova.local>` | API | no | From header of outgoing mail |
| `MAIL_OUTBOX_DIR` | no | – | API | no | Dev only: directory where the console provider stores `.eml` files |
| `SMTP_HOST` | no | – | API | no | SMTP server (required when `MAIL_PROVIDER=smtp`) |
| `SMTP_PORT` | no | `587` | API | no | SMTP port |
| `SMTP_USER` | no | – | API | **yes** | SMTP user |
| `SMTP_PASSWORD` | no | – | API | **yes** | SMTP password |
| `SMTP_SECURE` | no | `false` | API | no | Implicit TLS (port 465). `false` uses STARTTLS |
| `ACCOUNT_DELETION_GRACE_DAYS` | no | `14` | API | no | Days between a deletion request and the irreversible purge |
| `AUDIT_LOG_RETENTION_DAYS` | no | `730` | API | no | Audit-log (and security-event) retention in days; `0` keeps everything |
| `UPLOAD_MAX_VIDEO_MB` | no | `300` | API, Worker | no | Maximum video upload size (API validation and worker limit) |
| `UPLOAD_MAX_VIDEO_SECONDS` | no | `180` | API, Worker | no | Maximum video duration (also the trim limit) |
| `UPLOAD_MAX_IMAGE_MB` | no | `10` | API, Worker | no | Maximum image upload size |
| `THROTTLE_TTL_SECONDS` | no | `60` | API | no | Default rate-limit window |
| `THROTTLE_LIMIT` | no | `120` | API | no | Default requests per window and client |
| `THROTTLE_AUTH_TTL_SECONDS` | no | `60` | API | no | Window for `/auth/*` endpoints |
| `THROTTLE_AUTH_LIMIT` | no | `20` | API | no | Requests per window for `/auth/*` |
| `THROTTLE_SENSITIVE_TTL_SECONDS` | no | `3600` | API | no | Window for sensitive actions (password reset, e-mail verification) |
| `THROTTLE_SENSITIVE_LIMIT` | no | `10` | API | no | Requests per window for sensitive actions |
| `THROTTLE_REPORT_TTL_SECONDS` | no | `3600` | API | no | Window for user reports |
| `THROTTLE_REPORT_LIMIT` | no | `30` | API | no | Reports per window and user |
| `THROTTLE_EVENTS_TTL_SECONDS` | no | `60` | API | no | Window for `POST /events` |
| `THROTTLE_EVENTS_LIMIT` | no | `60` | API | no | `POST /events` requests per window and user (per IP when anonymous) |
| `NOTIFY_FOLLOWERS_ON_PUBLISH` | no | `true` | API | no | Notify followers when a video becomes public |
| `MAINTENANCE_ENABLED` | no | `true` | API | no | Run the repeatable maintenance jobs (purge, cleanup). Keep exactly one effective scheduler per deployment |
| `MAIL_QUEUE_ENABLED` | no | `true` | API | no | Send mail through the BullMQ `mail` queue |
| `PUSH_QUEUE_ENABLED` | no | `true` | API | no | Send push notifications through the BullMQ `push` queue |
| `PRIVACY_POLICY_URL` | no | – | API | no | Privacy-policy URL served by `GET /config` (store requirement) |
| `TERMS_OF_SERVICE_URL` | no | – | API | no | Terms URL served by `GET /config` |
| `ANDROID_APP_ID` | no | – | API | no | Android application id (assetlinks.json) |
| `ANDROID_SHA256_CERT_FINGERPRINTS` | no | – | API | no | Comma-separated signing-certificate fingerprints (assetlinks.json) |
| `IOS_TEAM_ID` | no | – | API | no | Apple team id (apple-app-site-association) |
| `IOS_BUNDLE_ID` | no | – | API | no | iOS bundle id |
| `ANDROID_STORE_URL` | no | – | API | no | Play Store URL used by share/landing pages |
| `IOS_STORE_URL` | no | – | API | no | App Store URL used by share/landing pages |
| `FCM_SERVICE_ACCOUNT_JSON` | no | – | API | **yes** | Firebase service-account JSON (inline) for push; unset disables push delivery |
| `FCM_SERVICE_ACCOUNT_PATH` | no | – | API | **yes** | Path to the service-account JSON file (alternative to the inline value) |
| `METRICS_ENABLED` | no | `false` | API | no | Expose the Prometheus endpoint `GET /metrics` (404 when disabled) |
| `METRICS_TOKEN` | no | – | API | **yes** | Bearer token accepted by `/metrics` (≥ 32 chars in production) |
| `METRICS_ALLOWED_IPS` | no | – | API | no | Comma-separated IPs/CIDRs allowed to scrape `/metrics` without a token |
| `STORAGE_PROVIDER` | production | – | API + Worker | no | `local` or `s3`. Production requires an explicit value (`s3` recommended) |
| `STORAGE_LOCAL_DIR` | no | – | API + Worker | no | Root directory of the local provider (API and worker must share it) |
| `STORAGE_ALLOW_LOCAL_IN_PRODUCTION` | no | `false` | API + Worker | no | Acknowledge the single-node limitation of the local provider in production |
| `S3_BUCKET` | no | – | API + Worker | no | Bucket name (s3 provider) |
| `S3_REGION` | no | `us-east-1` | API + Worker | no | Bucket region |
| `S3_ENDPOINT` | no | – | API + Worker | no | Custom endpoint for S3-compatible stores (MinIO, SeaweedFS, R2, …) |
| `S3_FORCE_PATH_STYLE` | no | `false` | API + Worker | no | Use path-style URLs (required by most self-hosted stores) |
| `S3_ACCESS_KEY_ID` | no | – | API + Worker | **yes** | S3 access key id |
| `S3_SECRET_ACCESS_KEY` | no | – | API + Worker | **yes** | S3 secret access key |
| `CDN_BASE_URL` | no | – | API + Worker | no | Public origin that serves public keys (CDN); default is the API media route / bucket URL |
| `SEED_ADMIN_EMAIL` | no | – | API | no | Seed: e-mail of the SUPER_ADMIN created by `npm run prisma:seed` |
| `SEED_ADMIN_PASSWORD` | no | – | API | **yes** | Seed: password of that admin (weak/placeholder refused in production) |
| `SEED_ADMIN_USERNAME` | no | – | API | no | Seed: username of that admin |
| `TEST_DATABASE_URL` | no | – | API | no | e2e: database URL; its name must end in `_test` |
| `TEST_REDIS_URL` | no | – | API | no | e2e: Redis URL |

### Video worker (`services/video-worker`)

| Variable | Required | Default | Used by | Secret | Description |
| --- | --- | --- | --- | --- | --- |
| `WORKER_CONCURRENCY` | no | `1` | Worker | no | Parallel video jobs per worker process (each runs FFmpeg) |
| `WORKER_STORY_CONCURRENCY` | no | `1` | Worker | no | Parallel story jobs per worker process |
| `FFMPEG_PATH` | no | `ffmpeg` | Worker | no | `ffmpeg` binary |
| `FFPROBE_PATH` | no | `ffprobe` | Worker | no | `ffprobe` binary |
| `FFMPEG_PRESET` | no | `veryfast` | Worker | no | x264 preset: speed vs. size trade-off |
| `FFMPEG_THREADS` | no | `0` | Worker | no | FFmpeg threads (`0` = auto) |
| `FFMPEG_TIMEOUT_SECONDS` | no | `1800` | Worker | no | Kill an FFmpeg process after this many seconds |
| `API_INTERNAL_URL` | yes | – | Worker | no | Base URL of the API as seen by the worker (e.g. `http://api:3000`) |
| `API_CALLBACK_TIMEOUT_MS` | no | `10000` | Worker | no | Timeout of one callback request to the API |
| `API_CALLBACK_RETRIES` | no | `4` | Worker | no | Retries of failed callbacks |
| `API_CALLBACK_RETRY_BASE_MS` | no | `500` | Worker | no | Base of the exponential back-off between callback retries |
| `PROGRESS_THROTTLE_MS` | no | `2000` | Worker | no | Minimum interval between progress callbacks |
| `WORKER_TMP_DIR` | no | – | Worker | no | Scratch directory for downloads and renditions (needs several × the upload size) |
| `WORKER_HEALTH_PORT` | no | `3100` | Worker | no | Port of the worker `/health` endpoint (`0` disables it) |
| `WORKER_HEALTH_HOST` | no | `0.0.0.0` | Worker | no | Bind address of the worker health endpoint |
| `WORKER_SHUTDOWN_GRACE_SECONDS` | no | `60` | Worker | no | Time a worker waits for running jobs on SIGTERM; keep `stop_grace_period` larger |

### Admin dashboard (`apps/admin`)

| Variable | Required | Default | Used by | Secret | Description |
| --- | --- | --- | --- | --- | --- |
| `API_BASE_URL` | yes | – | Admin | no | API origin used server-side by the admin BFF (no `/api/v1`) |
| `ADMIN_SESSION_SECRET` | yes | – | Admin | **yes** | Key that seals the admin session cookie (≥ 32 chars) |
| `ADMIN_MEDIA_ORIGINS` | no | – | Admin | no | Extra origins allowed for media in the admin CSP (CDN, bucket) |
| `ADMIN_ALLOWED_ORIGINS` | no | – | Admin | no | Extra public hosts accepted by the CSRF origin check (reverse proxy host names) |
| `ADMIN_COOKIE_SECURE` | no | – | Admin | no | `Secure` cookie flag (default `true` in production, `false` otherwise) |
| `ADMIN_IDLE_TIMEOUT_MINUTES` | no | `30` | Admin | no | Idle session timeout |
| `ADMIN_SESSION_MAX_HOURS` | no | `12` | Admin | no | Absolute session lifetime |
| `NEXT_PUBLIC_APP_NAME` | no | – | Admin | no | Product name shown in the admin UI (build-time) |

<!-- END GENERATED -->
<!-- prettier-ignore-end -->

### Docker Compose helpers (not application settings)

Used only by `docker-compose.yml` / `docker-compose.prod.yml`; see [`DEPLOYMENT.md`](DEPLOYMENT.md).

| Variable                                                                            | Purpose                                                                       |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`                                 | Credentials of the bundled PostgreSQL container (`DATABASE_URL` is derived)   |
| `REDIS_PASSWORD`                                                                    | Redis `requirepass` (production compose)                                      |
| `NOVA_IMAGE_REPO`, `NOVA_VERSION`                                                   | Image repository and tag of `api`, `api-migrate`, `worker`, `admin`           |
| `NOVA_API_IMAGE`, `NOVA_API_MIGRATE_IMAGE`, `NOVA_WORKER_IMAGE`, `NOVA_ADMIN_IMAGE` | Per-image overrides (digests)                                                 |
| `POSTGRES_IMAGE`, `REDIS_IMAGE`, `CADDY_IMAGE`, `PROMETHEUS_IMAGE`, `GRAFANA_IMAGE` | Pin third-party images                                                        |
| `API_DOMAIN`, `ADMIN_DOMAIN`, `ACME_EMAIL`, `API_MAX_BODY`                          | Caddy host names, ACME contact, request-body limit                            |
| `WORKER_CPUS`, `WORKER_MEMORY`                                                      | Resource limits of the worker container                                       |
| `GRAFANA_ADMIN_PASSWORD`, `PROMETHEUS_RETENTION`                                    | Optional `monitoring` profile                                                 |
| `NOVA_DATA_NETWORK_INTERNAL`                                                        | `false` only for hosts whose Docker cannot resolve names on internal networks |

## Mobile build-time configuration

`API_BASE_URL`, `WS_URL`, `APP_NAME`, `APP_DEEP_LINK_SCHEME`, `PRIVACY_POLICY_URL`, `TERMS_OF_SERVICE_URL` are passed
with `--dart-define`; the table is in [`apps/mobile/README.md`](../apps/mobile/README.md).

## Checking a configuration

```bash
# Does the API accept this environment? (prints every problem, exits non-zero)
npm run build -w @nova/api
NODE_ENV=production node --env-file=.env.production -e "require('./services/api/dist/config').parseConfig()"
```

`docker compose --env-file .env.production -f docker-compose.prod.yml config -q` additionally proves that every
variable the stack needs is present (`${VAR:?}` guards).
