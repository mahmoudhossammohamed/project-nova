# PROJECT_NOVA – Architecture

> `PROJECT_NOVA` is a temporary, configurable codename (`APP_NAME`). The platform is deliberately
> **general-purpose**: any person can publish short videos, showcase skills/projects, discover people
> and chat. Nothing in the code, schema, categories or copy is tied to a niche or audience.

## 1. System overview

```
 ┌────────────────┐   HTTPS/JSON + Socket.IO   ┌────────────────────────────┐
 │ Flutter mobile │ ─────────────────────────▶ │  services/api (NestJS)      │──┐
 └────────────────┘                            │  REST /api/v1, WS /realtime │  │ Prisma
 ┌────────────────┐  HTTPS (server-side BFF)   │  BullMQ producers/consumers │  ▼
 │ Next.js admin  │ ─────────────────────────▶ └──────┬───────────┬─────────┘ PostgreSQL
 └────────────────┘                                   │           │ Redis (cache, queues,
        direct PUT/GET (signed URLs)                  │ jobs      │ presence, rate limits,
 ┌────────────────┐◀───────────────────────────────┐  ▼           ▼ socket.io adapter)
 │ Object storage │  @nova/storage (local | S3)    └─ services/video-worker (FFmpeg)
 │ (+ CDN)        │◀──────────────────────────────────  HLS + MP4 + thumbnails
 └────────────────┘
```

| Component                   | Tech                                         | Responsibility                                                         |
| --------------------------- | -------------------------------------------- | ---------------------------------------------------------------------- |
| `apps/mobile`               | Flutter, Riverpod, GoRouter, Dio, Freezed    | Consumer app (feed, create, discover, inbox, profile)                  |
| `apps/admin`                | Next.js (App Router), TypeScript             | Moderation, user/content management, analytics                         |
| `services/api`              | NestJS, Prisma, PostgreSQL, Redis, Socket.IO | System of record, business rules, authorisation                        |
| `services/video-worker`     | Node + BullMQ + FFmpeg                       | Validate, probe, trim, thumbnail, transcode, HLS                       |
| `packages/shared-contracts` | TypeScript                                   | Error codes, permissions, queue/job/socket/storage contracts           |
| `packages/storage`          | TypeScript                                   | `StorageProvider` abstraction (`local`, `s3`) shared by API and worker |

## 2. Key design decisions (summaries; details in `docs/decisions/`)

1. **Modular monolith API.** One NestJS app with strict module boundaries (auth, users, profiles, categories, videos, feed, discover, social, comments, messaging, notifications, search, projects, stories, moderation, admin, analytics, media, share, plus the token-guarded `internal` callbacks used by the worker); cross-cutting infrastructure (errors, logging, metrics, queues, redis, throttling, maintenance jobs) lives in `src/common`. Modules talk through exported services, never through each other's tables where a service exists. Horizontal scaling by running more API replicas (stateless; Socket.IO uses `@socket.io/redis-adapter`, so rooms and events span replicas; when the polling transport is allowed, the proxy must use sticky sessions, see `docs/DEPLOYMENT.md#scaling-beyond-one-host`).
2. **PostgreSQL as the system of record; Redis for ephemeral state** (rate limits, BullMQ, presence, typing, view dedupe, short-lived caches).
3. **Direct-to-storage uploads.** The API signs short-lived upload URLs; large bodies never pass through the API (dev `local` adapter implements the same signed-URL protocol). Every upload is a `MediaAsset` (owner, purpose, MIME, size) validated on completion (HEAD + magic-byte sniffing) before any entity may reference its key.
4. **Processing pipeline.** `process-video` job → worker downloads source, probes (ffprobe), validates (duration/size/codec/stream sanity), applies optional trim, makes a thumbnail, produces a never-upscaling ladder (e.g. 360p/720p/1080p), packages HLS (fMP4/TS segments) plus a progressive MP4 fallback, uploads outputs and calls the API back (`/internal/...`). Failures are recorded on the video and visible in admin.
5. **Auth.** Short-lived JWT access tokens + opaque rotating refresh tokens stored hashed (`RefreshToken`), grouped in families for reuse detection. Argon2id password hashing. Email verification and password reset use single-use hashed tokens. Restricted (suspended/banned) accounts may authenticate to read their status and appeal but nothing else.
6. **Authorisation.** Roles (`USER`, `MODERATOR`, `ADMIN`, `SUPER_ADMIN`) map to permissions (`@nova/shared-contracts`). Visibility rules (public / followers / private, private accounts, blocks, moderation state) are implemented once in a policy layer and reused by every read path (profiles, videos, comments, stories, search, feed, messaging shares). Clients never decide access.
7. **Feed ranking** is an explicit, replaceable baseline (not ML) – see `docs/architecture/FEED_RANKING.md`. A `RankingStrategy` interface isolates it so a future recommender can replace it.
8. **Realtime.** Socket.IO namespace `/realtime`, JWT handshake auth, per-user rooms, server-side authorisation of every event, persistence-first message flow (write DB → ack sender → emit), delivery/read receipts, Redis presence/typing.
9. **Moderation.** User reports and automated rule/provider flags attach to a single `ModerationCase` per target. Automated signals are advisory; humans decide; every decision is an immutable `ModerationAction` plus an `AuditLog` row; users can appeal. Providers sit behind an interface (`TextModerationProvider`, `MediaModerationProvider`); the shipped implementation is keyword/regex rules only and is documented as such.
10. **Privacy & deletion.** Account deletion is a scheduled workflow (grace period, then irreversible purge/anonymisation by a maintenance job). Private messages are only reachable by participants over REST/WS; moderators cannot read chat content.
11. **Feature flags** live in `AppSetting` (stories, verification, registration) and are served by `GET /config`. Stories are a real, flag-gated module (`StoriesModule`, expiring media processed by the `story-processing` queue, visibility policy shared with the rest of the app).
12. **Configuration is validated at boot** (zod/class-validator); secrets only via environment; `.env.example` contains placeholders only.

## 3. Cross-cutting concerns

- **Observability:** structured JSON logs (pino) with request ids, `/health/live` + `/health/ready` (DB + Redis), a protected Prometheus endpoint `GET /metrics` (`METRICS_ENABLED`, bearer `METRICS_TOKEN` and/or `METRICS_ALLOWED_IPS`; hidden from Swagger, blocked at the reverse proxy) exposing `nova_*` HTTP duration, BullMQ queue depth and WebSocket gauges. Dashboards and alert rules are in `infrastructure/monitoring`.
- **Security:** Helmet, strict CORS allow-list, global validation pipe (whitelist + forbid unknown), throttling (Redis-backed), upload MIME/size allow-lists, constant-time secret comparisons, audit logging.
- **Pagination everywhere** (cursor for app, page for admin) and N+1 avoidance (batched `include`/`select`, viewer flags resolved with a single query per page).
- **Testing:** unit tests (services with mocks), integration/e2e tests against a real PostgreSQL + Redis, Flutter unit/widget tests, admin component tests, worker tests with real FFmpeg.

## 4. Repository deviations from the brief

- Added `packages/storage` (shared storage abstraction), `infrastructure/monitoring` (Prometheus rules, Grafana dashboard, log shipping) and `infrastructure/deployment` (Caddyfile, backup/restore/drill scripts, S3/CDN examples), plus `docker-compose.prod.yml`.
- npm workspaces at the repository root (`packages/*`, `services/*`, `apps/admin`); the Flutter app is managed by `pub`.
- Prisma schema lives in `services/api/prisma` (the worker talks to the API, not the DB).

## 5. Further reading

[`API.md`](API.md) · [`DATABASE.md`](DATABASE.md) · [`DEPLOYMENT.md`](DEPLOYMENT.md) · [`ENVIRONMENT_SETUP.md`](ENVIRONMENT_SETUP.md) · [`TESTING.md`](TESTING.md) · [`STORE_RELEASE.md`](STORE_RELEASE.md) · [`development/DEVELOPMENT_WORKFLOW.md`](development/DEVELOPMENT_WORKFLOW.md)

Scalability and data engineering: [`architecture/DATA_ARCHITECTURE.md`](architecture/DATA_ARCHITECTURE.md) (sources of truth, per-entity retention and deletion) · [`architecture/CACHING.md`](architecture/CACHING.md) · [`architecture/RELIABILITY.md`](architecture/RELIABILITY.md) (failure modes, SLOs) · [`architecture/BENCHMARKS.md`](architecture/BENCHMARKS.md) (load, profiling, failure injection) · [`architecture/CAPACITY_AND_COST.md`](architecture/CAPACITY_AND_COST.md) (unit costs, scenarios, scale-out triggers) · [`architecture/ROADMAP.md`](architecture/ROADMAP.md) · [`architecture/EVENTS.md`](architecture/EVENTS.md) · [`architecture/FEED_RANKING.md`](architecture/FEED_RANKING.md) · [`decisions/`](decisions/README.md)
