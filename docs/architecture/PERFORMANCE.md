# Performance

Measured on a 2-vCPU / 7 GB dev machine (shared with other processes), PostgreSQL 16 and Redis local, API running `node dist/main.js`
in development mode. Numbers are indicative; the machine was noisy, so differences under ~30 % are not significant.

> Sequential, per-endpoint measurements and query plans. For concurrent load (mixed, hot-video, spike), the CPU
> profile and Redis-outage failure injection, see [BENCHMARKS.md](BENCHMARKS.md).

## Reproducing

```bash
cd services/api
export DATABASE_URL=postgresql://nova:nova@localhost:5432/nova_api_perf
npm run prisma:migrate:deploy
npm run seed:demo                       # deterministic; refuses NODE_ENV=production and DB names without dev|test|demo|perf|local
# start the API on another port against that DB, then:
API_BASE=http://localhost:3400 USER_EMAIL=user0@demo.nova.test ADMIN_EMAIL=<a SUPER_ADMIN> node scripts/perf-probe.mjs
```

`seed:demo` (`DEMO_SCALE`, `DEMO_SEED` tune size and seed) creates ≈5k users, 20k videos, 27k hashtag links, 120k follows, 250k likes,
80k comments, 60k notifications, 3k conversations and 60k messages in about a minute. `scripts/perf-probe.mjs` logs in, runs each
endpoint 30× sequentially (3 warm-ups) and prints p50/p95/max. Query plans were captured with `auto_explain`
(`session_preload_libraries`, `log_min_duration=0`, `log_analyze`).

## Results (p50 / p95 ms, seeded dataset)

| Endpoint                           |     p50 |      p95 |
| ---------------------------------- | ------: | -------: |
| GET /feed/for-you                  | 44 – 53 |  67 – 94 |
| GET /feed/latest                   | 24 – 27 |  30 – 52 |
| GET /feed/for-you (anonymous)      |   5 – 6 |   8 – 20 |
| GET /videos/:id/comments           | 15 – 16 |  31 – 32 |
| GET /videos/:id                    |  6 – 12 |   9 – 25 |
| GET /search?q= (videos)            | 50 – 69 | 67 – 107 |
| GET /search?q= (users)             | 19 – 26 |  24 – 49 |
| GET /notifications                 |   4 – 7 |   7 – 12 |
| GET /conversations                 |  9 – 10 |  16 – 18 |
| GET /discover/overview             | 20 – 30 |  43 – 46 |
| GET /categories, /config, trending |  ≈1 – 2 |   2 – 11 |
| GET /admin/users                   |   3 – 4 |    4 – 7 |
| GET /admin/videos                  | 23 – 30 |  29 – 45 |
| GET /admin/comments (before)       |      34 |       46 |
| GET /admin/comments (after index)  |      12 |       14 |

Ranges are two runs (before/after the changes below). Everything user-facing stays below 110 ms p95 at 20k videos / 80k comments.

## Findings and changes

- **Admin comment list** (`ORDER BY createdAt DESC, id DESC`) did a parallel seq scan. Added index `comments_createdAt_id_idx`
  (migration `20261221000000_comments_created_idx`); plan is now an index scan of 20 rows (0.18 ms).
- **Categories** (`GET /categories`) are cached in Redis for 300 s (`categories:active`) and invalidated by admin create / update /
  delete. Trending hashtags (60 s) and public config / app settings were already cached.
- **N+1 guard**: `test/query-count.e2e-spec.ts` counts Prisma statements for the for-you and latest feeds, comments and notifications at
  page sizes 3 and 15 and requires identical counts (the test app enables Prisma `query` events).
- **Known, accepted**: admin video search (`caption ILIKE … OR EXISTS(hashtag)`) cannot use the trigram index because of the `OR`
  (≈45 ms at 20k rows); user search sorts ~150 trigram matches (20–70 ms); the admin analytics category breakdown costs ≈140 ms cold
  and the overview SQL ≈44 ms (both are admin-only and, for analytics, cached). Revisit with a `UNION` rewrite if the data grows 10×.
