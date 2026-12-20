# Feed ranking (baseline heuristic)

> **This is a hand-written heuristic, not machine learning.** There is no training, no embeddings and no
> model. It is transparent, deterministic for a given database state and cheap to run. Decision record:
> [0005](../decisions/0005-baseline-feed-ranking.md). Code: `services/api/src/modules/feed`.

## Endpoints

| Endpoint                                       | Ordering                             | Cursor                       |
| ---------------------------------------------- | ------------------------------------ | ---------------------------- |
| `GET /feed/for-you` (optional auth)            | ranking below                        | snapshot id + offset         |
| `GET /feed/following` (auth)                   | newest first, followed creators only | `(publishedAt, id)` keyset   |
| `GET /feed/latest?categoryId=` (optional auth) | newest first                         | `(publishedAt, id)` keyset   |
| `GET /discover/trending-videos`                | `trendingScore`                      | `(trendingScore, id)` keyset |

Every list goes through `VisibilityService.videoVisibleWhere`, so private/followers-only videos, private
accounts, blocks (either direction), moderation-removed and soft-deleted videos never appear. The viewer's own
videos are excluded from `for-you`.

## `for-you` pipeline

`RankingStrategy` (`ranking-strategy.ts`) is the extension point: it returns an ordered list of visible video
ids. `BaselineRankingStrategy` is bound to the `RANKING_STRATEGY` token; an ML recommender can replace it
without touching controllers.

1. **Candidates** (per source, merged and de-duplicated, all published within `candidateWindowDays`):
   followed creators (newest), top-3 categories of the viewer's affinity (by trending score), globally trending,
   and fresh uploads. Anonymous callers only get trending + fresh.
2. **Exclusions**: own videos, anything not visible to the viewer. Videos the viewer already watched
   (`VideoView` inside `seenWindowDays`) are **not dropped** but pushed behind all unseen ones, so the feed
   never runs dry on a small catalogue.
3. **Score** (all components are 0..1, `w` = weights below):

   ```
   score = w.recency    · 0.5^(ageHours / recencyHalfLifeHours)
         + w.engagement · min(1, (likes + 2·saves + 2·shares + 1.5·comments + completedWatches) / (views + 20) / 0.5)
         + w.popularity · trendingScore / max(trendingScore of the candidates)
         + w.following  · [author is followed]
         + w.affinity   · affinity(category) / max(affinity)
   ```

   The `+ 20` smooths tiny samples (one like on one view is not "100 % engagement"). Affinity comes from
   `UserCategoryAffinity`, bumped by interactions (view 0.2, completed view 0.6, like 1, save 1.5, share 1;
   capped at 50) and decayed exponentially with half-life `affinityHalfLifeDays` when read.

4. **Diversity re-rank** (greedy): repeatedly take the best remaining item after subtracting
   `creatorRepeatPenalty` × (items of the same creator already picked) and `seenPenalty` for seen videos.
   Ties break on the video id, so the result is deterministic.
5. **Snapshot**: the first page stores the ordered ids (`snapshotSize`, default 200) in Redis
   (`feed:snapshot:<id>`, TTL `snapshotTtlSeconds`, default 15 min). `nextCursor` = base64url
   `{ s: snapshotId, o: offset }`. Later pages slice the snapshot, re-check visibility (a video deleted or
   hidden in between is skipped) and return real data. Consequences:
   - no duplicates and no reordering between pages while the snapshot lives, even though counters change;
   - the feed has a finite depth (`snapshotSize`); `nextCursor` is `null` at the end;
   - a cursor is bound to the viewer it was issued for (another user gets `400`);
   - if the snapshot expired the ranking is recomputed and continues at the same offset – best effort,
     a repeat or gap is possible in that case (documented trade-off, avoids server-side state forever).

## Trending score

`recompute-trending` (maintenance task, every 15 minutes, Redis lock) writes `Video.trendingScore`:

```
ln(1 + views + 3·likes + 4·comments + 5·shares + 4·saves) · 0.5^(ageHours / trendingHalfLifeHours)
```

for videos published within `trendingWindowDays` (older, unpublished and deleted videos are reset to 0). Counters
are lifetime counters, so this is an age-decayed popularity ranking, not a velocity measure.
Trending hashtags count tag uses on public videos of the last 7 days (cached 60 s).

## Weights and configuration

Defaults live in `feed.config.ts` (`DEFAULT_FEED_WEIGHTS`). Override any subset with the optional environment
variable `FEED_RANKING_WEIGHTS` (JSON; unknown keys and negative/non-numeric values are ignored, invalid JSON logs a warning and uses the defaults):

```
FEED_RANKING_WEIGHTS={"recency":0.4,"creatorRepeatPenalty":0.2,"snapshotTtlSeconds":600}
```

| Key                                            | Default            | Meaning                                           |
| ---------------------------------------------- | ------------------ | ------------------------------------------------- |
| `recencyHalfLifeHours`                         | 48                 | recency halves every N hours                      |
| `recency` / `engagement` / `popularity`        | 0.35 / 0.30 / 0.10 | component weights                                 |
| `following` / `affinity`                       | 0.25 / 0.25        | creator / category boosts                         |
| `creatorRepeatPenalty`                         | 0.15               | per earlier pick of the same creator              |
| `seenPenalty`                                  | 0.5                | seen videos (they also sort after unseen ones)    |
| `affinityHalfLifeDays`                         | 30                 | affinity decay                                    |
| `candidatesFollowed/Affinity/Trending/Fresh`   | 150/150/100/100    | pool size per source                              |
| `candidateWindowDays`                          | 30                 | candidates are at most this old (except trending) |
| `snapshotSize` / `snapshotTtlSeconds`          | 200 / 900          | snapshot depth and lifetime                       |
| `seenWindowDays`                               | 30                 | memory of watched videos                          |
| `trendingHalfLifeHours` / `trendingWindowDays` | 72 / 30            | trending score                                    |

## Known limitations

- No collaborative filtering or content understanding: "relevance" is categories, follows and counters only.
- Cold start: new accounts see trending + fresh content until they accumulate affinity.
- Popularity is self-reinforcing; the recency decay and creator-diversity penalty limit but do not remove it.
- Snapshots are per viewer in Redis; losing Redis means a re-rank, not data loss.
