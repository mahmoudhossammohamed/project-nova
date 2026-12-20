# Search

Module: `services/api/src/modules/search`. Endpoints (`API_CONTRACT.md` §3.6): `GET /search` (`q`, `type`
= `all|users|videos|hashtags|categories|projects`, filters, `cursor`, `limit`), `GET /search/suggestions`,
`GET|DELETE /search/history`, `DELETE /search/history/:id`, `GET /search/trending`.

## Matching & ranking

Queries are normalised (trimmed, lowercased, leading `#`/`@` removed, ≥ 2 characters) and LIKE wildcards are escaped
(`escapeLike`; Prisma does not escape them). Per entity type two candidate sets are fetched (prefix, substring; up to
150 each, case-insensitive). Ranking is done in the service:

`exact 100 > prefix 70 > word-prefix 45 > substring 30`, plus popularity (followers/likes/views, capped at +20) and a
verified-user boost. Ties: id. **Deviation:** the cursor is an offset into the bounded, ranked candidate window, not a
keyset.

## Privacy

Everything passes `VisibilityService` (blocks, private accounts, restricted/deleted users, video/project visibility);
results are rendered with `UserPresenter`, `VideoPresenter` (via `FeaturePortsService.videoViews`) and
`ProjectPresenter`, so viewer flags and signed media URLs are correct. Hidden content never appears, also not through
suggestions or history.

## Indexes

Trigram GIN indexes cannot be expressed in Prisma. `prisma/sql/search_indexes.sql` (idempotent: `CREATE EXTENSION IF NOT
EXISTS pg_trgm`, `CREATE INDEX IF NOT EXISTS … USING gin (… gin_trgm_ops)`) is applied by
`npm run db:search-indexes -w @nova/api` (needs `DATABASE_URL`) and by the e2e global setup.
**Integrator:** fold this file into the baseline migration; the database role needs permission to create extensions.

## History, suggestions, trending

- History: recorded for authenticated users, first page only, unless `record=false`; max 50 entries per user, repeats
  bump the timestamp; deletable singly or entirely.
- Each recorded search also writes a `SearchEvent`. Suggestions and trending queries use a 7-day window and require
  ≥ 2 distinct users (prevents one user from planting terms). Trending hashtags reuse `HashtagsService.trending`.
- `prune-search-events` (maintenance queue) deletes events older than 30 days.
