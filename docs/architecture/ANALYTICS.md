# Analytics

> Code: `services/api/src/modules/analytics`, `common/activity`. All numbers are computed from real rows; there are no
> demo values. Shapes: [ADMIN_API_VIEWS](../api/ADMIN_API_VIEWS.md); creator endpoints: API_CONTRACT §3.12.

## Activity tracking

`ActivityTracker.touch(userId)` is called fire-and-forget by `JwtAuthGuard` for every authenticated request. Redis keeps
it cheap: `SET NX` per user + UTC day guards the `user_daily_activity` insert (`ON CONFLICT DO NOTHING`) and a 5-minute
key throttles `User.lastActiveAt`. Failures are logged, never raised. Active users, growth and retention derive from this
table.

## Creator analytics (`/analytics/*`)

Per-creator totals and daily series (zero-filled with `generate_series`) from `video_views`, likes, comments, shares;
per-video detail for the owner only (another creator's video is `404`).

## Admin analytics (`/admin/dashboard/overview`, `/admin/analytics/*`)

Dates are UTC; range endpoints take inclusive `from`/`to`.

| Endpoint     | Definition                                                                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `overview`   | `activeUsers.d1` = active today; `d7`/`d30` = distinct users in the last 7/30 days incl. today; `newUsers` likewise on `createdAt`                        |
| `growth`     | per day (or week) `newUsers`, `newVideos`, `activeUsers`, `views`; every bucket present                                                                   |
| `content`    | series, top videos by views in range, categories                                                                                                          |
| `retention`  | cohort = signup day; `dN` = share of the cohort active exactly N days later (1, 7, 30); `null` while that day is in the future                            |
| `moderation` | open reports/cases, pending appeals, average resolution time, breakdowns                                                                                  |
| `storage`    | `byPurpose` from uploaded `MediaAsset` rows, plus `processedVideoBytes`/`processedVideos` (READY, non-deleted `Video.sizeBytes`); `totalBytes` is the sum |
| `processing` | videos per `processingStatus`, failures in the last 24 h, latest failures                                                                                 |

**Processing duration.** `last30Days.queueWaitSeconds` (`processingQueuedAt → processingStartedAt`) and
`processingSeconds` (`processingStartedAt → processingCompletedAt`) give exact p50/p95 stage times from the worker
timestamps. Rows created before those columns existed have NULL timestamps and are skipped. The legacy
`averageDurationSeconds` is still the `updatedAt − createdAt` approximation and is kept for compatibility.

**Caching.** Heavy aggregates are cached in Redis for 60 s, so the dashboard may lag by up to a minute.
