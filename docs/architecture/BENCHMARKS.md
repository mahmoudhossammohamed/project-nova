# Benchmarks

> Concurrent load, profiling and failure-injection results for the API. Sequential per-endpoint latency and query-plan
> findings live in [PERFORMANCE.md](PERFORMANCE.md); SLOs and failure behaviour in [RELIABILITY.md](RELIABILITY.md);
> what the numbers mean for capacity and cost in [CAPACITY_AND_COST.md](CAPACITY_AND_COST.md).

## 1. Environment and caveats

- One shared Windows dev machine (other processes running), PostgreSQL 16 and Redis 7 on the same host. **One** API process
  (`node dist/main.js`, production build, `NODE_ENV=development` so the dev secrets are accepted). The load generator ran on the
  same machine, so it competed with the API for CPU.
- Dataset: `npm run seed:demo` (≈5k users, 20k videos, 120k follows, 250k likes, 80k comments, 60k notifications).
- Rate limits were relaxed (`THROTTLE_*`) so the test measured the system rather than the limiter.
- Database `nova_perf` had two `ALTER DATABASE` settings during the runs:
  - `auto_explain` (`log_min_duration=40ms`, `analyze`, `buffers`) to capture plans of slow statements. This adds overhead to
    every statement above the threshold, so the numbers are slightly pessimistic.
  - `max_parallel_workers_per_gather = 0`. See §4: on this host, starting parallel workers cost ≈200 ms per query.
- Treat absolute numbers as indicative. A production instance (dedicated vCPUs, a database on its own host, no profiler, no
  load generator on the box) will do better. Treat the **ratios and bottleneck analysis** as the result.

## 2. Reproducing

```bash
cd services/api
export DATABASE_URL=postgresql://nova:nova@localhost:5433/nova_perf
npm run prisma:migrate:deploy
DEMO_LOGIN_PASSWORD='Str0ng!Passw0rd' npm run seed:demo   # demo users user{i}@demo.nova.test can then sign in
npm run build
# start the API on :3400 against that database (relax THROTTLE_* for load tests), then:
API_BASE=http://localhost:3400 LOAD_SCENARIO=mixed LOAD_CONCURRENCY=25 LOAD_DURATION_S=30 node scripts/load-test.mjs
API_BASE=http://localhost:3400 LOAD_SCENARIO=hot   LOAD_CONCURRENCY=25 LOAD_DURATION_S=30 node scripts/load-test.mjs
API_BASE=http://localhost:3400 LOAD_SCENARIO=spike LOAD_CONCURRENCY=10 LOAD_SPIKE_FACTOR=4 LOAD_DURATION_S=45 node scripts/load-test.mjs
```

`scripts/load-test.mjs` signs in `LOAD_USERS` demo users and runs virtual users (VUs) in closed loops. It prints per-operation
and overall p50/p95/p99/max latency, throughput, errors and 429s; `LOAD_JSON=1` prints JSON instead.

| Scenario | Workload per VU iteration                                                                                                                                             |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mixed`  | Weighted realistic session: for-you and latest feed pages, video detail, comments, `POST /events` batches, views, like/unlike, comment, follow/unfollow, unread count |
| `hot`    | Every VU hammers the **same** video: detail, views, like/unlike, comments. Exercises row-lock contention on a viral video's counters                                  |
| `spike`  | Starts at `LOAD_CONCURRENCY`, then jumps to `× LOAD_SPIKE_FACTOR` VUs for the middle third of the run                                                                 |

## 3. Results

### 3.1 Baseline (concurrency 1)

| Metric                  | Value               |
| ----------------------- | ------------------- |
| Throughput              | 19.8 req/s          |
| Overall p50 / p95 / p99 | 33.9 / 134 / 254 ms |

### 3.2 Concurrent scenarios (25 VUs, `DATABASE_POOL_MAX=25`)

| Scenario                 | Requests | Throughput | p50 / p95 / p99 / max (ms) | Errors                                                       |
| ------------------------ | -------: | ---------: | -------------------------- | ------------------------------------------------------------ |
| mixed, 30.5 s            |     1425 | 46.8 req/s | 413 / 1350 / 1834 / 2836   | 3 legitimate 404s (unfollow of a user not followed), 0 × 429 |
| hot (single video), 30 s |     1217 | 40.2 req/s | 484 / 1567 / 2636 / 4936   | 0                                                            |
| spike 10 → 40 VUs, 45 s  |     2069 | 45.9 req/s | 211 / 1709 / 2597 / 2957   | 2 × 404                                                      |

Mixed scenario, p50 by operation (ms):

| for-you | latest | video | comments | events | views | like | comment | follow | unread |
| ------: | -----: | ----: | -------: | -----: | ----: | ---: | ------: | -----: | -----: |
|     519 |    396 |   342 |      484 |    140 |   328 | 1058 |    1253 |   1248 |    199 |

- **Hot video:** no errors, no deadlocks, no lost updates. Counter updates serialise on the video row, so like p99 reached
  4.9 s at 25 concurrent writers to one row. See §5 for mitigations.
- **Spike:** a 4× jump in VUs did not raise throughput, as expected for a saturated instance; latency rose instead.
  for-you p50 was 289 ms and p95 1813 ms. No errors and no crash: the instance queues work rather than failing.

## 4. Bottleneck analysis

1. **Pool size is not the limit.** Raising `DATABASE_POOL_MAX` from 10 to 25 did not change throughput. During the
   mixed run the API process used 33.8 s of CPU over 30.5 s of wall time: the single Node event loop was saturated.
2. **CPU profile under load** (V8 sampling profiler, 100 s window, `prof.cjs` / `prof-summary.cjs` session tooling):

   | Self time                                         |                             Share |
   | ------------------------------------------------- | --------------------------------: |
   | idle (waiting on I/O)                             |                              67 % |
   | native (socket `writev`, etc.)                    |                             8.4 % |
   | `@prisma/client` (query building, result mapping) |                             7.1 % |
   | node core                                         |                             5.9 % |
   | application code                                  | 2.4 % (feed `ranking.ts` ≈ 1.2 %) |
   | `pg` driver                                       |                             1.3 % |
   | Prisma wasm query compiler                        |                             0.9 % |
   | GC                                                |                             0.6 % |
   | NestJS                                            |                             0.6 % |
   | ioredis                                           |                             0.5 % |

   No single hotspot dominates. Per-request cost (≈25 ms CPU on the mixed workload) is spread across the ORM,
   serialisation, logging writes and framework overhead. Micro-optimising one function would not move throughput
   materially. **The scaling lever is more processes**: stateless replicas behind a load balancer, or Node cluster mode.
   The API is already stateless: shared Redis, the Socket.IO Redis adapter, and BullMQ for background work.

3. **Parallel query startup on Windows.** Small queries that the planner chose to parallelise paid ≈200 ms to start
   workers on this host. Disabling parallel gather for the OLTP database removed that, and plans stayed index-based.
   On Linux, worker startup is far cheaper. Keep the default there unless `auto_explain` shows the same pattern; OLTP
   queries on this workload never benefit from parallelism.
4. **Writes** (like, comment, follow) cost 2–3× reads. They run a transaction (row insert + counter update), then a
   notification enqueue and an analytics event. On a saturated event loop each extra round-trip waits behind other
   requests. Their latency falls with the read latency once the instance is not CPU-bound.

## 5. Hot-content behaviour and mitigations

The single-row counter (`videos.likesCount` and similar) is correct and simple, but it serialises writers. At about
40 req/s per instance this was not an error source. Mitigations, in order of when to introduce them:

1. Horizontal replicas (reads scale linearly; the hot video's detail can be served from the cache).
2. Batch counter increments for a hot video in Redis (`HINCRBY`) and flush them to Postgres every few seconds. Only do
   this when `pg_stat_activity` shows lock waits on `videos` rows. It changes counter freshness from immediate to a few
   seconds, which the product accepts for public counts.
3. Sharded counters (`video_counter_shards`, N rows per video) if lock waits remain after batching.

## 6. Failure injection: Redis outage

An API started with `REDIS_URL=redis://127.0.0.1:6399` (nothing listening), against the seeded database.

| Probe                                         | Before fixes                                                                        | After fixes                                                                                                                                                                                                                                    |
| --------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup                                       | Never listened: bootstrap awaited a BullMQ `upsertJobScheduler` that queues forever | Listens; schedules register in the background                                                                                                                                                                                                  |
| `GET /health/live`                            | n/a                                                                                 | 200                                                                                                                                                                                                                                            |
| `GET /health/ready`                           | n/a                                                                                 | 503 (`redis: down`, `database: up`), so load balancers drain the instance                                                                                                                                                                      |
| `GET /feed/latest`, anonymous `/feed/for-you` | 500 (throttler storage threw)                                                       | 200 in 0.09–0.35 s (in-memory rate limiting)                                                                                                                                                                                                   |
| `POST /auth/login`                            | 500 after 4.2 s                                                                     | 503 `SERVICE_UNAVAILABLE` + `Retry-After` in 0.098 s (fails closed, by design)                                                                                                                                                                 |
| Authenticated for-you (first / second)        | n/a                                                                                 | 200 in 997 / 136 ms                                                                                                                                                                                                                            |
| Video detail                                  | n/a                                                                                 | 200 in 40 ms                                                                                                                                                                                                                                   |
| `POST /videos/:id/views`                      | n/a                                                                                 | 204 in 31 ms (acknowledged, **not counted**: no dedupe available)                                                                                                                                                                              |
| Like / unlike                                 | n/a                                                                                 | 200 in 231 / 39 ms                                                                                                                                                                                                                             |
| Comment                                       | n/a                                                                                 | 201 in 101 ms                                                                                                                                                                                                                                  |
| Unread count                                  | n/a                                                                                 | 200 in 18 ms                                                                                                                                                                                                                                   |
| `POST /events`                                | Would hang: the BullMQ enqueue never settles                                        | 202 in 21 ms. Enqueue fails fast (`QueueUnavailableError`) and the batch is inserted directly into `analytics_events` (verified in the DB). Server-side events from like/comment take the same path instead of leaking never-settling promises |

The second run (after the enqueue fix) measured like 117 ms, comment 96 ms and view 50 ms.

Full degradation semantics: [RELIABILITY.md §3](RELIABILITY.md#3-dependency-failure-modes).
Probe script: `degraded.cjs` (session tooling). It signs in on a healthy instance, then calls the degraded one with that
token. This works because both instances share JWT secrets.

## 7. Proposed SLOs and per-instance capacity

From the numbers above, using a 50–60 % CPU target to leave headroom for spikes and GC:

| SLO (per region, measured at the load balancer) | Target                                |
| ----------------------------------------------- | ------------------------------------- |
| Feed (`/feed/for-you`, `/feed/latest`) p95      | < 300 ms                              |
| Video detail and comments p95                   | < 200 ms                              |
| Writes (like, comment, follow) p95              | < 500 ms                              |
| Availability of read endpoints (5xx ratio)      | 99.9 % monthly                        |
| Planning capacity per API instance (1 vCPU)     | **20–25 req/s** of the mixed workload |

Revisit these targets after the first production month, using real P50/P95/P99 data from `nova_http_request_duration_seconds`.
