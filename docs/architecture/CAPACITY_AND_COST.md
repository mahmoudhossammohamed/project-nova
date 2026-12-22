# Capacity and cost

> Inputs: measured per-instance throughput ([BENCHMARKS.md](BENCHMARKS.md)), the encoding ladder
> (`services/video-worker/src/pipeline/ladder.ts`) and public list prices (mid-2025, rounded; check your provider).
> Everything marked _assumption_ should be replaced with production telemetry after launch: the admin dashboards
> already expose most inputs (DAU, views, watch time, storage bytes, processing times, playback quality).

## 1. Unit costs

### Storage per uploaded video

The ladder never upscales: 360p (CRF 26, ≤ 900 kbps), 720p (CRF 24, ≤ 2.8 Mbps) and 1080p (CRF 23, ≤ 5.5 Mbps) HLS,
plus one progressive MP4 (≤ 720p) as a fallback, plus a thumbnail. The source upload is kept so videos can be
reprocessed: the worker deletes only its own outputs on retry.

| 30 s 1080p phone video                | Typical (CRF ≈ 60 % of cap) | Worst case (all rungs at maxrate) |
| ------------------------------------- | --------------------------: | --------------------------------: |
| Source upload (_assumption_: 12 Mbps) |                       45 MB |                             45 MB |
| HLS 360p + 720p + 1080p + audio       |                       22 MB |                             36 MB |
| MP4 fallback (720p)                   |                        7 MB |                             11 MB |
| **Total**                             |                 **≈ 75 MB** |                       **≈ 92 MB** |

At $0.023/GB-month (S3 Standard), 1,000 videos cost about **$1.7/month**, and the cost grows linearly forever unless
lifecycle rules apply (see §3).

### Transcoding

libx264 for three rungs plus MP4 on the worker runs at about 2–3 vCPU-seconds per second of video (_assumption_;
measure it with `processingSeconds` in admin processing analytics). A 30 s video costs about 75 vCPU-s, or roughly
**$0.001** on a $0.04/vCPU-hour instance. Transcoding is negligible next to delivery. Keep self-hosted FFmpeg until
the worker fleet exceeds about 20 vCPUs continuously; managed services cost $0.01–0.03 per minute of output **per rung**,
which is 10–50× more.

### Delivery (CDN), the dominant cost

| Input                                                                | Value                                       |
| -------------------------------------------------------------------- | ------------------------------------------- |
| Average delivered bitrate (_assumption_: mostly 720p on mobile, ABR) | ≈ 1.9 Mbps                                  |
| Average watched seconds per view (_assumption_: 50 % of 30 s)        | 15 s                                        |
| Data per view, plus prefetch waste of about 20 %                     | ≈ 4.3 MB                                    |
| **Per 1,000 views**                                                  | **≈ 4.3 GB → $0.09–0.37** at $0.02–0.085/GB |

Prefetch waste is bounded by the mobile `PrefetchPolicy`: one or two items ahead, only the first segments, and
nothing under memory pressure or on a starving buffer.

### Database, cache, events

| Item                   | Unit                                                                 | Note                                              |
| ---------------------- | -------------------------------------------------------------------- | ------------------------------------------------- |
| API instance (1 vCPU)  | 20–25 req/s mixed workload                                           | BENCHMARKS §7, a conservative dev-box measurement |
| `analytics_events` row | ≈ 350 B including indexes                                            | _assumption_; 90-day retention                    |
| Redis                  | ≈ 2–5 KB per active session (feed snapshot, auth state, dedupe keys) | Feed snapshots dominate: ≤ 200 ids × 900 s TTL    |

## 2. Scenarios

Workload _assumptions_ per daily active user (DAU) per day:

- 150 API requests;
- 40 video views;
- 100 analytics events;
- 1 % of DAU upload one 30 s video;
- the peak hour is 3× the daily average.

|                                              |                      10k DAU |                                 100k DAU |                                            1M DAU |                  10M DAU |
| -------------------------------------------- | ---------------------------: | ---------------------------------------: | ------------------------------------------------: | -----------------------: |
| Peak API req/s                               |                           52 |                                      520 |                                             5,200 |                   52,000 |
| API instances (1 vCPU, 22 req/s, +1 for N+1) |                            4 |                                       25 |                                             ≈ 240 |                 see note |
| Views per day                                |                         400k |                                       4M |                                               40M |                     400M |
| CDN egress per month                         |                        52 TB |                                   0.5 PB |                                              5 PB |                    52 PB |
| Videos uploaded per day                      |                          100 |                                       1k |                                               10k |                     100k |
| Media storage growth per month               |                       0.2 TB |                                   2.3 TB |                                             23 TB |                   230 TB |
| `analytics_events` rows (90 days)            |                          90M |                                     900M |                                                9B |                      90B |
| Postgres                                     | 1 primary (2 vCPU) + standby | 1 primary (8 vCPU) + standby + 1 replica | Primary (32 vCPU) + replicas; events off Postgres |                   See §4 |
| Dominant monthly cost (CDN at $0.02–0.04/GB) |                      ≈ $1–2k |                                ≈ $10–20k |                                       ≈ $100–200k |               negotiated |
| CDN cost per DAU per month                   |                 ≈ $0.10–0.20 |                             ≈ $0.10–0.20 |                                      ≈ $0.10–0.20 | lower (commit discounts) |

Notes:

- CDN egress: 400k views × 4.3 MB × 30 days ≈ 52 TB/month at 10k DAU. Bandwidth scales linearly with views, so **cost
  per active user is roughly constant at $0.10–0.20 per DAU per month** and is driven by bitrate and watch time. Those
  are the levers: per-title encoding, AV1/HEVC rungs for capable devices (−30–50 % bytes), and capping cellular
  playback at 720p.
- Compute at 1M DAU assumes today's per-request CPU cost. Before that point, the per-request work identified in
  BENCHMARKS §4 (ORM mapping, serialisation, logging) and production-grade vCPUs (typically 2–3× this dev box) should
  cut the instance count severalfold. The 10M column is outside what this architecture should be sized for without the
  §4 changes.

## 3. Cost controls in place and planned

| Control                                                                        | Status                                                                                                                           |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Unclaimed uploads deleted after 7 days                                         | **In place** (maintenance job)                                                                                                   |
| Failed or rejected processing outputs removed                                  | **In place** (worker cleans its prefix)                                                                                          |
| Stories expire after 24 h, media deleted                                       | **In place**                                                                                                                     |
| Analytics events 90 days, search events 30 days                                | **In place** (`ANALYTICS_EVENT_RETENTION_DAYS`, daily prune in 10k batches)                                                      |
| Account purge deletes media                                                    | **In place**                                                                                                                     |
| Never-upscaling ladder, rungs scaled by pixel count                            | **In place**                                                                                                                     |
| Bounded prefetch on mobile                                                     | **In place** (`PrefetchPolicy`)                                                                                                  |
| Move source uploads to infrequent-access storage after 30 days (−45 %)         | Planned (bucket lifecycle rule, no code change)                                                                                  |
| Drop the MP4 fallback when the HLS playback share exceeds 99 % (−10 % storage) | Planned; measure the fallback share with `playback_error` and rendition properties                                               |
| Capacity alerts: queue age, DB connections, storage growth, CDN egress         | Prometheus rules in `infrastructure/monitoring` cover the queue and DB; storage and egress alerts belong in the provider console |

## 4. Scale-out triggers

Introduce each piece of infrastructure **only** when its trigger fires. Each row names the signal, the threshold, the
change and its cost.

| Trigger (measured)                                                                                                             | Change                                                                                                                                                             | Expected benefit                  | Operational cost                                                     |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------- | -------------------------------------------------------------------- |
| API CPU > 60 % sustained, or p95 above SLO with an idle DB                                                                     | More API replicas (stateless)                                                                                                                                      | Linear read throughput            | Low                                                                  |
| Primary CPU > 60 % from reads, or read p95 dominated by DB time                                                                | Read replica(s) for feeds, search and admin analytics (Prisma read-replica extension); writes and read-your-writes paths stay on the primary                       | 2–4× read headroom                | Medium: lag monitoring, routing rules                                |
| `replicas × DATABASE_POOL_MAX` > ≈ 200, or connection errors                                                                   | PgBouncer (transaction mode)                                                                                                                                       | Connection fan-in                 | Low                                                                  |
| `analytics_events` > 200M rows, or prune runs > 10 min                                                                         | Monthly partitioning on `receivedAt` (retention becomes `DROP PARTITION`)                                                                                          | O(1) retention, smaller indexes   | Low to medium: partition creation job                                |
| Event ingest > 2–5k events/s sustained, or more than two independent consumers needed, or replay beyond 7 days                 | Kafka or a managed stream (Kinesis, Event Hubs, Pub/Sub) in front of the same normaliser; `analytics_events` becomes one sink                                      | Decoupled consumers, long replay  | High: a new cluster to operate. Prefer managed                       |
| Analytical queries hurting OLTP, or > 1B raw events, or a need for > 90-day history                                            | Export events (Parquet on object storage) plus a warehouse (BigQuery, Snowflake or ClickHouse); dashboards move there                                              | Isolation, cheap history          | Medium to high                                                       |
| Search p95 > 300 ms on the replica, or a need for relevance tuning, synonyms or multilingual stemming                          | OpenSearch or Meilisearch fed by indexing jobs on content writes (BullMQ), with periodic full reindex; PostgreSQL stays authoritative and the index is rebuildable | Better relevance, offloaded DB    | Medium: indexing pipeline, deletion propagation                      |
| Lock waits on hot `videos` rows (`pg_stat_activity`)                                                                           | Redis counter batching, then sharded counters (BENCHMARKS §5)                                                                                                      | Removes hot-row serialisation     | Low                                                                  |
| Redis memory > 70 % of `maxmemory`, or cache traffic delaying BullMQ                                                           | Separate cache Redis (`allkeys-lru`) from the queue Redis (`noeviction`)                                                                                           | Isolation of failure and eviction | Low                                                                  |
| Primary write throughput beyond the largest instance (writes > ≈ 10k/s sustained) **after** the above, or dataset > ≈ 5 TB hot | Shard by `userId` (Citus or application-level)                                                                                                                     | Write scale                       | **Very high**: cross-shard queries, rebalancing. Not before 10M+ DAU |
