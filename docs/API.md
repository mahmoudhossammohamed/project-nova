# API overview

`services/api` is a **modular NestJS monolith**: one stateless process that serves REST under `/api/v1`, a Socket.IO
namespace for realtime chat and a few unversioned operational endpoints. It is the only component that talks to
PostgreSQL; the video worker and both clients go through it.

| Document                                                                              | Use it for                                                           |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [`api/API_CONTRACT.md`](api/API_CONTRACT.md)                                          | **Binding contract**: conventions, every view model, every endpoint  |
| [`packages/shared-contracts/openapi.json`](../packages/shared-contracts/openapi.json) | Generated OpenAPI 3 snapshot (195 operations, checked in CI)         |
| Swagger UI `/api/docs`, JSON `/api/docs-json`                                         | Interactive docs of the running API (dev default; off in production) |
| [`api/WEBSOCKET.md`](api/WEBSOCKET.md)                                                | Realtime protocol                                                    |
| [`api/ADMIN_API_VIEWS.md`](api/ADMIN_API_VIEWS.md)                                    | Admin-facing view models                                             |
| [`development/API_DEVELOPMENT.md`](development/API_DEVELOPMENT.md)                    | How to add a module / endpoint                                       |

## Architecture

```
HTTP ─▶ Helmet/CORS ─▶ request id + pino ─▶ metrics ─▶ throttler ─▶ JwtAuthGuard ─▶ Roles/Permissions
      ─▶ ValidationPipe (whitelist, forbid unknown) ─▶ controller ─▶ service ─▶ PrismaService ─▶ PostgreSQL
                                                                      └──────▶ Redis (cache, queues, presence)
      ◀─ presenters (view models) ◀─ AllExceptionsFilter (uniform error envelope)
```

- **Modules** (`src/modules`): `auth`, `users`, `profiles`, `categories`, `videos`, `media` (uploads), `feed`,
  `discover`, `search`, `social`, `comments`, `projects`, `stories`, `messaging`, `notifications`, `share`,
  `moderation`, `analytics`, `admin`, `internal` (worker callbacks).
- **Shared infrastructure** (`src/common`): auth guards, audit log, pagination helpers, queues (BullMQ), realtime
  service, throttling, privacy/visibility policy, mail, push (FCM), health, metrics, logging, error filter.
- Controllers stay thin; services own business rules; **presenters** turn rows into the documented view models, so
  clients never see database shapes.
- Visibility (public / followers / private, blocks, moderation state) is implemented once and reused by every read
  path ([`architecture/PRIVACY_AND_VISIBILITY.md`](architecture/PRIVACY_AND_VISIBILITY.md)).

## Versioning

The version is in the URL: `/api/v1/…`. Within `v1` changes are additive (new optional fields, new endpoints); clients
ignore unknown fields. A breaking change introduces `/api/v2` next to `v1`. Unversioned: `GET /health/live`,
`GET /health/ready`, `GET /metrics` (protected, hidden from Swagger). `GET /api/v1/config` publishes feature flags,
limits and store/legal links to the apps.

## Authentication

- `POST /auth/register`, `/auth/login` return `{ user, tokens }`. Send `Authorization: Bearer <accessToken>`.
- Access token: JWT, 15 min. Refresh token: opaque, 30 days, **rotated on every use**; reuse of an old token revokes
  the whole family (`POST /auth/refresh`, `/auth/logout`, `/auth/sessions`).
- Argon2id password hashing, e-mail verification and password reset with single-use hashed tokens, login lockout
  (`429 RATE_LIMITED` + `Retry-After`).
- Roles `USER` / `MODERATOR` / `ADMIN` / `SUPER_ADMIN` map to permissions; suspended or banned users can only reach
  routes marked `@AllowRestricted`. Status and role are read from the database (≤ 10 s cache), not from the token.
- Worker → API callbacks use `/api/v1/internal/*` with `X-Internal-Token` (`INTERNAL_API_TOKEN`); the reverse proxy
  blocks these paths from the internet.

Details: [`architecture/AUTHENTICATION.md`](architecture/AUTHENTICATION.md), ADR [0004](decisions/0004-auth-token-model.md).

## Conventions

| Topic        | Rule                                                                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Format       | JSON, `camelCase`, ISO-8601 UTC timestamps, UUID ids                                                                                                                            |
| Pagination   | App lists: `?limit=20&cursor=<opaque>` (limit 1–50) → `{ items, nextCursor }`. Admin tables: `?page&pageSize≤100&sort&order&q` → `{ items, page, pageSize, total, totalPages }` |
| Idempotency  | Like/save/follow/block are idempotent; chat messages carry a `clientMessageId` unique per sender                                                                                |
| Localisation | `Accept-Language` (`en`, `ar`)                                                                                                                                                  |
| Rate limits  | Redis-backed buckets: default, `/auth/*`, sensitive actions, reports (`THROTTLE_*`); `429` + `Retry-After`                                                                      |
| Media        | Absolute URLs in view models; private media gets short-lived signed URLs                                                                                                        |
| Uploads      | Direct to storage with signed URLs (see below)                                                                                                                                  |

### Errors

Every failure uses one envelope (request id echoes the `x-request-id` header, which you can send yourself):

```json
{
  "statusCode": 400,
  "code": "VALIDATION_FAILED",
  "message": "Validation failed",
  "details": [{ "field": "email", "message": "email must be an email" }],
  "requestId": "0b9f5c1e-…",
  "timestamp": "2026-12-20T11:00:00.000Z",
  "path": "/api/v1/auth/register"
}
```

`code` comes from the `ErrorCode` enum in `@nova/shared-contracts` (`UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`,
`CONFLICT`, `RATE_LIMITED`, `ACCOUNT_SUSPENDED`, `ACCOUNT_BANNED`, …) and is stable; `message` is for humans. Readiness
failures answer `503` with `code: "SERVICE_UNAVAILABLE"`.

### Uploads and processing

1. Images (avatars, covers, project and chat media): `POST /uploads` creates a `MediaAsset` and returns a signed,
   size-pinned `PUT` URL; videos: `POST /videos/:id/upload-url`.
2. The client uploads straight to object storage (the API never proxies large bodies).
3. `POST /uploads/:id/complete` (videos: `POST /videos/:id/upload-complete`) validates the object (HEAD + magic-byte
   sniffing). For videos this enqueues a `process-video` BullMQ job; the worker transcodes (HLS ladder, MP4 fallback,
   thumbnail) and reports through the internal callbacks. Progress and failures are visible on the video
   (`processingStatus`) and over WebSocket/push.

See [`architecture/VIDEO_PIPELINE.md`](architecture/VIDEO_PIPELINE.md).

## WebSocket

Socket.IO namespace `/realtime` (path `/socket.io`), authenticated with the access token in the handshake `auth`
payload. Chat is persistence-first (write to PostgreSQL → ack the sender → emit to participants' `user:<id>` rooms), with
delivery/read receipts, typing indicators and Redis-backed presence. Every event is authorised on the server.
Horizontal scale uses `@socket.io/redis-adapter`; **with several API replicas, the proxy must use sticky sessions**
if clients may fall back to HTTP long-polling (the mobile client tries `websocket` first, then `polling`). Protocol:
[`api/WEBSOCKET.md`](api/WEBSOCKET.md).

## Operations endpoints

| Endpoint            | Purpose                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| `GET /health/live`  | Process is up (used by container healthchecks)                                                    |
| `GET /health/ready` | PostgreSQL + Redis reachable; `503` otherwise                                                     |
| `GET /metrics`      | Prometheus text format; disabled unless `METRICS_ENABLED=true`; bearer token and/or IP allow-list |

Metrics: `nova_http_request_duration_seconds` (histogram by method/route template/status), `nova_http_requests_total`,
`nova_queue_jobs{queue,state}` (BullMQ waiting/active/delayed/failed, read at scrape time), `nova_ws_connections`, plus
Node.js process metrics. Dashboards and alert rules: [`infrastructure/monitoring`](../infrastructure/monitoring);
setup in [`DEPLOYMENT.md`](DEPLOYMENT.md#monitoring).

## Working with the API locally

```bash
npm run start:dev -w @nova/api                    # http://localhost:3000, Swagger at /api/docs
npm run openapi:export -w @nova/api               # regenerate packages/shared-contracts/openapi.json
npm run openapi:check -w @nova/api                # CI: fails when the snapshot is stale
```
