# Reliability

> Code: `services/api/src/common/resilience` (timeouts, retry with jitter, circuit breaker), `common/health`,
> `common/redis`, `common/throttling`, `common/queues`, `modules/feed`. Evidence: [BENCHMARKS.md](BENCHMARKS.md) §6.
> Design principle: **user-facing reads and core writes depend only on PostgreSQL.** Everything else (Redis, queues,
> ranking, analytics, push, mail, CDN) degrades with a defined behaviour instead of failing the request.

## 1. Primitives

| Primitive                   | Where                                             | Behaviour                                                                                                                                                                                                |
| --------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `withTimeout(op, ms, work)` | `common/resilience`                               | Rejects with `TimeoutError`; passes an `AbortSignal` to abort-aware work; swallows the late result                                                                                                       |
| `retryWithBackoff`          | `common/resilience`                               | Full-jitter exponential backoff, `retryOn` predicate (never retries 4xx/validation)                                                                                                                      |
| `CircuitBreaker`            | `common/resilience`                               | Closed → open after N consecutive failures → half-open single probe after `resetTimeoutMs`                                                                                                               |
| BullMQ job options          | `DEFAULT_JOB_OPTIONS` (shared contracts)          | 3 attempts, exponential backoff from 5 s; failed jobs kept 7 days (the dead-letter set), replayable from the admin queue tools                                                                           |
| Idempotency                 | Throughout                                        | Deterministic job ids (`video-<id>`), `eventId` primary key with `skipDuplicates`, `ON CONFLICT DO NOTHING` for daily activity, conditional state transitions (`updateMany where processingStatus in …`) |
| Fail-fast enqueue           | `QueuesService.add`                               | Rejects immediately while Redis is known to be down, and after 3 s otherwise (the BullMQ connection itself retries forever)                                                                              |
| Rate limiting               | Redis-backed throttler, per-account login limiter | Falls back to per-replica in-memory windows if Redis fails; login fails closed                                                                                                                           |
| Graceful shutdown           | Nest shutdown hooks                               | Queues and the Redis connection close; in-flight requests finish                                                                                                                                         |

## 2. Health and readiness

- `GET /health/live`: the process is up. Never checks dependencies, so a dependency outage never restarts the fleet.
- `GET /health/ready`: PostgreSQL and Redis pings (3 s timeout each). Returns 503 when either is down, so the load
  balancer drains the instance. If _all_ instances report 503 (a shared Redis outage), load balancers that fail open
  (most do) keep routing, and §3 applies.
- Metrics: `/metrics` (Prometheus): HTTP latency histograms per route, queue depths per state, cache and feed
  counters, process metrics. See [DEPLOYMENT.md § Monitoring](../DEPLOYMENT.md#monitoring).

## 3. Dependency failure modes

### Redis unavailable (verified, BENCHMARKS §6)

`RedisService.available` tracks the connection (`ready` → true, `close`/`end` → false). Fail-open callers check it and
skip Redis instantly instead of waiting about 1 s per call for ioredis retries.

| Component                                    | Behaviour                                                                                                                                                  | Trade-off accepted                                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| API bootstrap                                | Starts. Maintenance schedules register in the background                                                                                                   | —                                                                                                                 |
| Cache (`CacheService`)                       | Miss → PostgreSQL loader; writes skipped                                                                                                                   | Higher DB load; hot paths are indexed                                                                             |
| Rate limiting                                | Per-replica in-memory fixed windows (max 50k keys)                                                                                                         | With N replicas, the effective limit is about N×                                                                  |
| Sign-in                                      | **Fails closed**: 503 `SERVICE_UNAVAILABLE` + `Retry-After`                                                                                                | Without failure counters, password guessing would be unlimited. Existing sessions keep working                    |
| Token refresh                                | Works: refresh tokens are in PostgreSQL                                                                                                                    | —                                                                                                                 |
| Account state                                | Loaded from PostgreSQL per request                                                                                                                         | Session-revocation markers are unavailable, so a logged-out access token stays valid until it expires (short TTL) |
| For-you feed                                 | Ranks per request; snapshots not stored; deeper pages re-rank                                                                                              | A repeat across pages is possible during the outage                                                               |
| View counting                                | `204` acknowledged, **not counted** (no dedupe)                                                                                                            | Counter integrity over completeness                                                                               |
| Activity tracking                            | Skipped                                                                                                                                                    | DAU slightly under-counted for the outage window                                                                  |
| Job enqueue (processing, mail, push, events) | Fails fast. Upload completion → 503 (the client retries; the video stays `UPLOADED`); analytics → direct idempotent DB insert; mail/push → logged, dropped | Notification emails and pushes during the outage are lost; in-app notifications (PostgreSQL) are not              |
| Socket.IO (Redis adapter)                    | Local-instance delivery only                                                                                                                               | Cross-instance realtime events are missed; clients re-sync on reconnect                                           |
| Upload progress                              | Shows a status-derived progress                                                                                                                            | Cosmetic                                                                                                          |

### PostgreSQL unavailable

Readiness → 503. Requests fail with 500/503. There is no write buffering, by design: PostgreSQL is the source of truth,
and queuing writes elsewhere would create a second one. Recovery: managed failover (RPO ≈ 0 with synchronous standby,
RTO minutes) and PITR. See [DEPLOYMENT.md § Backups and restore](../DEPLOYMENT.md#backups-and-restore) for the backup and restore drill.

### Ranking slow or failing

Each ranking runs under `withTimeout` (`rankingTimeoutMs` = 1.5 s) inside a per-replica `CircuitBreaker` (opens after 5
consecutive failures, for 30 s). On failure or when open, the **fallback feed** is served: recent, visible, popular
videos, not personalised, with a 60 s snapshot. `nova_feed_ranking_fallback_total{reason}` counts it. Personalisation
loss never makes the feed unusable.

### Video worker down or slow

Uploads are accepted and the video moves to `QUEUED`, visible to its owner as processing. Jobs wait in the queue.
`close-stale-processing` returns videos stuck in `PROCESSING` past the stale threshold to a retryable `FAILED` state, so
none are stuck forever. Queue depth and age are exported for alerting.

### Analytics pipeline down

Events fall back to a direct insert. If PostgreSQL is also down, `POST /events` returns 503 with `Retry-After`, and the
mobile `EventTracker` keeps its bounded batch and retries with backoff. User-facing features never depend on
analytics.

### CDN or object storage unavailable

The API keeps serving metadata. The player shows a retryable error and records `playback_error`, which the admin
playback-quality view aggregates. Mitigation at scale: a multi-CDN or origin-shield failover (a DNS change, not code).

## 4. Service-level objectives

Initial targets derived from measurements (BENCHMARKS §7). Review them monthly against real traffic.

| SLI                                                  | SLO                        | Measured by                                                                 |
| ---------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------- |
| Read availability (non-5xx share of GET `/api/v1/*`) | 99.9 % / 30 days           | `nova_http_requests_total`                                                  |
| Feed latency p95                                     | < 300 ms                   | `nova_http_request_duration_seconds{route=~"/api/v1/feed.*"}`               |
| Write latency p95 (like, comment, follow)            | < 500 ms                   | Same histogram                                                              |
| Upload → `READY` p95 for a ≤ 60 s video              | < 2 min                    | `processingQueuedAt` → `processingCompletedAt` (admin processing analytics) |
| Video startup time p75 (client)                      | < 1.5 s                    | `video_view_start.startupMs` (admin playback-quality)                       |
| Playback failure rate                                | < 1 % of view starts       | `playback_error` / `video_view_start`                                       |
| Fallback-feed share                                  | < 1 % of for-you snapshots | `nova_feed_ranking_fallback_total`                                          |

Error budget policy: when a 30-day budget is exhausted, reliability work takes priority over features for that service.

## 5. Back-pressure

- Per-IP and per-user rate limits (`THROTTLE_*`) with presets for auth, sensitive, report and event-ingestion endpoints.
- Bounded inputs everywhere: page size clamps, analytics batch max, upload size and duration limits.
- Queue concurrency is fixed per worker. When the backlog grows, jobs wait in Redis instead of overloading workers.
  Scale workers on queue age.
- The database pool is bounded (`DATABASE_POOL_MAX`, default 10 per replica). Size it as
  `replicas × pool ≤ max_connections − headroom`, or put PgBouncer (transaction mode) in front when replicas × pool
  exceeds ≈200.
