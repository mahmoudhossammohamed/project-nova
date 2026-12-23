# Caching

> Code: `services/api/src/common/redis` (`RedisService`, `CacheService`), plus the feature services listed below.
> Rule zero: **Redis is never a source of truth for user data.** Every cached value can be rebuilt from PostgreSQL by its
> loader, and every user-visible write commits to PostgreSQL first.

## 1. Layers

| Layer       | Where                                                                    | What                                                                                                                                                                                                                                                                                                                                    |
| ----------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CDN / HTTP  | In front of storage (production)                                         | HLS segments, MP4 fallback, thumbnails. Immutable, content-addressed paths, long `Cache-Control`                                                                                                                                                                                                                                        |
| Mobile      | `apps/mobile` (feed controller state, `AccountSnapshot`, player buffers) | Loaded feed pages held in memory (usable offline; refresh keeps the user's position). First For You page and profile saved per account for instant start (feed: 24 h; no signed links). ≤ 3 warm players (`PrefetchPolicy`) and an image disk cache ([mobile guide](../development/MOBILE_DEVELOPMENT.md#saved-data-and-instant-start)) |
| Process     | In-memory `Map`s with a size bound                                       | Moderation rule regexes (15 s), the local-storage public-check (5 s), single-flight promises                                                                                                                                                                                                                                            |
| Distributed | Redis via `CacheService.remember` (cache-aside) and purpose-built keys   | Everything in §3                                                                                                                                                                                                                                                                                                                        |

## 2. `CacheService` guarantees

- **Namespacing and versioning:** keys are `cache:v<CACHE_SCHEMA_VERSION>:<key>`. Bump the version when a cached shape
  changes incompatibly, so old and new replicas never read each other's payloads during a rolling deploy.
- **Stampede protection:** concurrent misses for one key inside a process share one loader (single-flight). TTLs are
  jittered ±10 % so keys written together do not expire together.
- **Negative caching** (`negativeTtlSeconds`) for lookups that legitimately return nothing.
- **Failure handling:** a Redis error degrades reads to a miss (the loader runs against PostgreSQL) and makes writes no-ops.
  While `RedisService.available` is `false` (connection known to be down), both skip Redis entirely instead of waiting
  ≈1 s for ioredis retries. `del` is always attempted, for correctness.
- **Metrics:** `nova_cache_requests_total{namespace,result=hit|miss|negative_hit|error}` and
  `nova_cache_load_duration_seconds{namespace}`. Hit rate per namespace = `hit / (hit + miss + negative_hit)`.

## 3. Cached entities: TTL and consistency model

| Entity / key                                                      | TTL                            | Invalidation                                 | Consistency model                                                                                                                                                                                      |
| ----------------------------------------------------------------- | ------------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Active categories `categories:active`                             | 300 s                          | Deleted on admin create/update/delete        | Read-your-writes for admins, eventual (≤ 5 min) for other replicas' in-flight loads                                                                                                                    |
| Trending hashtags `hashtags:trending:<n>`                         | 60 s                           | TTL only                                     | Eventual (≤ 60 s); a derived ranking, no correctness impact                                                                                                                                            |
| Blocked-user ids `blocked:<userId>`                               | 30 s                           | Deleted for both users on block/unblock      | Read-your-writes for both parties. Privacy checks on detail endpoints also query the DB                                                                                                                |
| Public config / app settings                                      | 60 s                           | Deleted on admin update                      | Eventual (≤ 60 s)                                                                                                                                                                                      |
| Admin analytics aggregates                                        | 60 s                           | TTL only                                     | Dashboard may lag ≤ 60 s (documented in the UI)                                                                                                                                                        |
| Account state `auth:state:<userId>` (status, role, token version) | 10 s                           | Written on status/role change and logout-all | Near-real-time revocation (≤ 10 s)                                                                                                                                                                     |
| Revoked session markers `auth:sess-revoked:<sessionId>`           | Access-token lifetime          | Set on logout / refresh-token reuse          | Lets short-lived access tokens die early. While Redis is down, and for one marker lifetime after, sessions are checked in PostgreSQL                                                                   |
| Feed snapshots (ranked candidate ids per viewer/session)          | 900 s (fallback feed: 60 s)    | Replaced on refresh                          | Snapshot isolation for a scroll session: deeper pages come from the same ranking, so no duplicates or skips. Items are re-hydrated from PostgreSQL, so deletions and privacy changes apply immediately |
| View dedupe `SET NX` (viewer + video)                             | 30 min (`VIEW_DEDUPE_SECONDS`) | n/a                                          | Guards counter integrity: a view is counted at most once per window. Without Redis, views are acknowledged but not counted                                                                             |
| Upload progress                                                   | 24 h                           | Overwritten by worker                        | Advisory UI only                                                                                                                                                                                       |
| Daily activity guard / `lastActiveAt` throttle                    | 26 h / 5 min                   | n/a                                          | Bounds DB writes to one per user per day / 5 min                                                                                                                                                       |
| Rate-limit counters (throttler, login failures)                   | Window length                  | Expire                                       | Authoritative only for their window; never user data                                                                                                                                                   |
| Presence / last seen                                              | 60 s / 30 days                 | Heartbeat                                    | Ephemeral by definition                                                                                                                                                                                |
| Refresh tokens                                                    | n/a                            | n/a                                          | **Not cached**: stored hashed in PostgreSQL (`refresh_tokens`), the source of truth                                                                                                                    |

"Already seen" filtering for the feed is read from `video_views` (30-day window, indexed by viewer), not from Redis, so it
survives cache loss.

Not cached, on purpose: like/follow state and counts on detail screens (must be read-your-writes for the actor, and the
indexed lookups take ≈1 ms), comments (paginated, change often), and notifications (the unread count is a cheap
indexed count).

## 4. Memory, eviction and deployment

- One Redis runs with `maxmemory-policy noeviction`. BullMQ requires this: evicting a job key would corrupt queues. Cache
  keys are safe under `noeviction` because every one has a TTL. The risk is that a full Redis rejects **writes**,
  including job enqueues. Alert at 70 % of `maxmemory` (`redis_memory_used_bytes / redis_memory_max_bytes`).
- Split trigger: when cache keys exceed ≈30 % of Redis memory, or cache traffic dominates Redis CPU, move caching to a
  second Redis with `allkeys-lru`. That only needs a separate `CACHE_REDIS_URL`, because `CacheService` is the only cache
  entry point. Queues, rate limits and the Socket.IO adapter stay on the `noeviction` instance.
- Warming: no explicit warm-up job is needed today. The hot paths (categories, trending, config) rebuild in < 50 ms, and
  single-flight means a cold replica issues one query per key. Viral-video detail is served by an indexed primary-key
  lookup. Add a warm-up only if `nova_cache_load_duration_seconds` p95 for a namespace exceeds ≈100 ms.

## 5. Behaviour during a Redis outage

See [RELIABILITY.md §3](RELIABILITY.md#3-dependency-failure-modes). In short: reads fall through to PostgreSQL, rate
limiting becomes per-replica and in-memory, view counting pauses, sign-in, MFA and e-mail codes fail closed with 503,
and `/health/ready`
reports 503 so the load balancer prefers healthy instances.
