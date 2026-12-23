# 0008 – Redis is never required for correctness; degrade instead of failing

**Context.** Redis holds caches, rate-limit counters, BullMQ queues, presence, view dedupe and feed snapshots. ioredis
and BullMQ retry forever by default, so a Redis outage made the API hang at bootstrap, return 500 on every throttled
route and hang on every enqueue (verified by failure injection, BENCHMARKS §6).
**Decision.** PostgreSQL is the only store whose loss stops core features. `RedisService.available` tracks the
connection, and each Redis use has an explicit outage policy: caches fail open to the loader; rate limiting falls back
to bounded in-memory windows; enqueues fail fast (3 s timeout, immediate rejection when known down) and callers choose
503, a direct DB insert or drop; view counting stops (no dedupe means no count); and **sign-in, MFA and e-mail-code
checks fail closed** (503), because without attempt counters guessing would be unlimited. Readiness reports 503, so
balancers prefer healthy instances.
**Consequences.** A Redis outage reduces quality (no caching, per-replica rate limits, lost push and mail, uncounted
views) but keeps browsing, playback and interactions working. Every new Redis use must state its outage policy
(see `docs/architecture/CACHING.md`). Trade-off details: `docs/architecture/RELIABILITY.md` §3.
