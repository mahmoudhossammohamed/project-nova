# Engineering roadmap: bottlenecks, risks and priorities

> Snapshot of the scalability programme (workstreams 1–14 of the engineering brief). Evidence lives in
> [BENCHMARKS.md](BENCHMARKS.md), [PERFORMANCE.md](PERFORMANCE.md) and [RELIABILITY.md](RELIABILITY.md). Each item
> names its trigger. Nothing below is scheduled "because big platforms do it".

## 1. Identified bottlenecks and risks

| #   | Finding                                                                                          | Evidence                         | Severity            | Status                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------ | -------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------- |
| B1  | A Redis outage hung bootstrap, failed every throttled route (500), hung logins and enqueues      | Failure injection, BENCHMARKS §6 | Critical            | **Fixed** (ADR 0008)                                                                                           |
| B2  | Per-instance throughput is CPU-bound in Node (≈45 req/s on the dev box) with no dominant hotspot | CPU profile, BENCHMARKS §4       | High at scale       | Mitigated by stateless scale-out; per-request cost reduction remains open (P2-1)                               |
| B3  | Hot video: counter updates serialise on one row (like p99 4.9 s at 25 concurrent writers)        | `hot` scenario                   | Medium              | Open, behind a trigger (P2-2)                                                                                  |
| B4  | Ranking failure could break the main feed                                                        | Design review                    | High                | **Fixed**: timeout, circuit breaker, fallback feed                                                             |
| B5  | Parallel-query startup cost ≈200 ms on small OLTP queries (Windows host)                         | `auto_explain`                   | Low (host-specific) | Documented; check on Linux production                                                                          |
| R1  | Client-reported engagement could inflate counters                                                | Design review                    | High                | **Fixed**: counters only change via authenticated writes; views deduped; events allow-listed and never counted |
| R2  | Duplicate event delivery                                                                         | Design review                    | Medium              | **Fixed**: `eventId` PK + `skipDuplicates`                                                                     |
| R3  | Videos stuck in `PROCESSING` after a worker crash                                                | Design review                    | Medium              | **Fixed**: `close-stale-processing` task, explicit state machine                                               |
| R4  | Purge leaving PII in derived stores                                                              | Design review                    | High                | **Fixed**: events anonymised in the purge transaction; audit IP/UA scrubbed; media deleted                     |
| R5  | Restoring a backup resurrects purged accounts                                                    | Design review                    | Medium              | Documented procedure (re-run the purge from `account.purged` audit entries); automation open (P1-3)            |
| R6  | Mobile feed cache is memory-only, so a cold start offline shows nothing                          | Code review                      | Medium              | Open (P1-1)                                                                                                    |
| R7  | Mobile changes not validated locally (no Flutter SDK on the build box)                           | —                                | Medium              | Validated by CI (`mobile` job)                                                                                 |

## 2. Done in this programme

- Telemetry: HTTP latency histograms (P50/P95/P99 from Prometheus), cache, feed and analytics metrics, request ids.
- Resilience primitives (timeout, jittered retry, circuit breaker) and the feed fallback.
- Hardened `CacheService`: single-flight stampede protection, negative caching, a TTL on every key, Redis-down
  fail-open.
- A versioned event contract and ingestion (`POST /events`), idempotent consumer, dead-letter and replay, retention.
- An explicit processing state machine with stage timestamps, plus processing and playback-quality analytics for
  admins.
- Negative feedback ("not interested") feeding ranking.
- Mobile: an adaptive prefetch policy (direction, velocity, buffer health, memory, network), batched analytics
  events, not-interested.
- A concurrent load-test harness (mixed, hot, spike), profiling and failure injection.
- Architecture documents: data architecture, caching, reliability, benchmarks, capacity and cost; ADRs 0008–0012.

## 3. Prioritised next work

### P1: next (low cost, clear user value)

1. **Disk-persisted feed cache on mobile** (R6). Persist the last N feed items (metadata only, no media) to
   `shared_preferences` or a small file; show them instantly on cold start and while offline.
2. **Production telemetry baseline.** Run a two-week measurement and replace every _assumption_ in
   [CAPACITY_AND_COST.md](CAPACITY_AND_COST.md) and the SLOs in [RELIABILITY.md](RELIABILITY.md) with observed values.
3. **Purge replay after restore** (R5). Add a script that reads `account.purged` audit entries newer than a dump and
   re-runs the purge.
4. **Bucket lifecycle rules:** move source uploads to infrequent-access storage after 30 days.
5. **Client crash and error reporting:** the `CrashReporter` interface and global hooks already exist (`NoopCrashReporter`
   by default). Choose a vendor and pass its adapter to `bootstrap()`.

### P2: when triggered

1. **Per-request CPU** (B2), when the API fleet exceeds about 20 instances: trim Prisma `select`s on hot paths, cache
   serialised feed items, and sample request logging.
2. **Hot-counter batching** (B3), when `pg_stat_activity` shows lock waits on `videos` rows.
3. **Read replica**, when the primary's read CPU exceeds 60 %.
4. **Event-table partitioning**, when `analytics_events` exceeds 200M rows.
5. **Separate cache Redis**, when Redis memory exceeds 70 % or cache traffic delays queues.

### P3: scale tier (each needs its trigger and an ADR)

Streaming platform for events, warehouse/lake, dedicated search engine, organisation tenancy (ADR 0012 boundary),
multi-region read path, ML ranking model behind `RankingStrategy` (offline evaluation plus a flag-gated experiment).
Triggers: [CAPACITY_AND_COST.md §4](CAPACITY_AND_COST.md#4-scale-out-triggers).
