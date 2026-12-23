# Data architecture

> Companion documents: [DATABASE.md](DATABASE.md) covers conventions, counters, pagination, migrations and the
> purge procedure; [CACHING.md](CACHING.md), [EVENTS.md](EVENTS.md), [ANALYTICS.md](ANALYTICS.md),
> [FEED_RANKING.md](FEED_RANKING.md), [SEARCH.md](SEARCH.md), [PRIVACY_AND_VISIBILITY.md](PRIVACY_AND_VISIBILITY.md)
> and [CAPACITY_AND_COST.md](CAPACITY_AND_COST.md). The schema itself is `services/api/prisma/schema.prisma` (48
> models).

## 1. Layers and sources of truth

```mermaid
flowchart LR
  subgraph OLTP["PostgreSQL – system of record"]
    T[(Transactional tables)]
    E[(analytics_events – raw log)]
  end
  O[(Object storage – media bytes)]
  R[(Redis – derived, ephemeral)]
  A[Aggregates – SQL over T and E, cached 60 s]
  F[Ranking features – affinities, counters, feedback]
  C[Clients] -- writes --> T
  C -- "POST /events" --> E
  C -- signed upload --> O
  T --> R
  T --> A
  E --> A
  T --> F
```

| Layer (as the brief separates them)  | Where it lives today                                                                                                                  | Source of truth?                                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 1. Transactional application data    | PostgreSQL tables                                                                                                                     | **Yes**                                                                                                       |
| 2. Raw behavioural events            | `analytics_events` (append-only, 90-day retention)                                                                                    | No: it only _describes_ behaviour. Likes, follows, views etc. are authoritative in their own tables           |
| 3. Cleaned analytical data           | The same table after server-side normalisation (`event-normalizer.ts`: allow-listed properties, clamped numbers, server `receivedAt`) | No                                                                                                            |
| 4. Aggregated metrics                | SQL aggregates over layers 1–2 (`AdminAnalyticsService`, creator analytics), cached in Redis for 60 s                                 | No: recomputable at any time                                                                                  |
| 5. ML / ranking features             | `user_category_affinities`, counters on `videos`, `video_feedback`, `video_views`                                                     | Affinities are derived (rebuildable from interactions); `video_feedback` is a user decision and authoritative |
| Media bytes                          | Object storage (S3-compatible), served via CDN                                                                                        | **Yes** for bytes; `MediaAsset`/`Video` rows are the source of truth for ownership and state                  |
| Cache, rate limits, queues, presence | Redis                                                                                                                                 | **Never**. See [CACHING.md](CACHING.md)                                                                       |

A warehouse or lake is deliberately **not** introduced yet. The thresholds that justify one are in
[CAPACITY_AND_COST.md §4](CAPACITY_AND_COST.md#4-scale-out-triggers). The event schema (`eventId`, `schemaVersion`,
`occurredAt`, `receivedAt`) is already warehouse-shaped, so the migration is an export job, not a redesign.

## 2. Entity catalogue

Conventions apply to every table unless stated otherwise:

- UUIDv7 primary keys.
- `timestamp(3)` time columns.
- `CHECK (… >= 0)` on counters.
- Composite PKs for relationship rows.
- `deletedAt` soft delete for user-visible content.
- Ownership is enforced in services through the visibility policy layer; there is no RLS (single application role).

"Deletion" in the tables below means what happens to the row when the _owning user_ is purged.

### Identity and accounts

| Entity                        | Key / uniqueness                                | Owner, access                                                | Retention, deletion                                                                               | Consistency                                            |
| ----------------------------- | ----------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `User`                        | PK id; unique `email` (lower-cased), `username` | Self; admins (no password hash or token ever leaves the API) | Until deletion. Purge deletes the row, or tombstones it when RESTRICT refs exist (no PII remains) | Strong                                                 |
| `Profile`, `UserSettings`     | PK = `userId` (1:1)                             | Self writes; profile readable per privacy settings           | Cascade                                                                                           | Strong (always read from PostgreSQL)                   |
| `RefreshToken`                | PK id; unique `tokenHash`; `familyId`           | System only                                                  | Expired rows pruned; cascade                                                                      | Strong (rotation + reuse detection in one transaction) |
| `AuthToken` (verify or reset) | unique hash                                     | System only                                                  | 24 h after expiry; single use                                                                     | Strong                                                 |
| `DeviceToken`                 | unique `token`                                  | Self                                                         | Cascade; invalid tokens removed on push failure                                                   | Strong                                                 |

### Content

| Entity                                               | Key / uniqueness                                                            | Owner, access                               | Retention, deletion                                                  | Consistency                                                                                        |
| ---------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `MediaAsset`                                         | unique `storageKey`                                                         | Uploader; referenced at most once           | Unclaimed after 7 days → deleted with the object                     | Strong                                                                                             |
| `Video`                                              | PK id; `processingStatus` state machine (UPLOADING→…→READY/FAILED/REJECTED) | Author; readers per visibility + moderation | Soft delete; purge cascades, storage prefix deleted best-effort      | Strong; feed snapshots hold ids only and re-hydrate rows, so edits and deletions apply immediately |
| `Category`, `Hashtag`, `VideoHashtag`                | unique slug or tag; composite PK                                            | Admin (categories); system (tags)           | Tags survive; `videosCount` maintained transactionally               | Strong                                                                                             |
| `Comment`, `CommentLike`                             | PK id / composite                                                           | Author; visible iff the video is visible    | Soft delete; cascade on purge (counters on others' rows decremented) | Strong                                                                                             |
| `Project` (+ images, videos, likes), `PortfolioLink` | PK id                                                                       | Owner                                       | Soft delete; cascade                                                 | Strong                                                                                             |
| `Story`, `StoryView`                                 | PK id / composite                                                           | Author; followers or public                 | 24 h, then expired and purged                                        | Strong                                                                                             |

### Social graph and interactions

| Entity                             | Key                                                  | Notes                                                                                                                                                                |
| ---------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Follow`, `FollowRequest`, `Block` | Composite PK (`followerId`, `followingId`) and so on | Both directions indexed; counters change in the same transaction; blocks are cached ≤ 30 s (a block takes effect within 30 s on cached paths, immediately on writes) |
| `VideoLike`, `VideoSave`           | Composite PK                                         | Idempotent via `skipDuplicates` / `deleteMany` count                                                                                                                 |
| `VideoView`                        | PK id; `viewerId` SetNull                            | Append-only; deduped per viewer and video for 30 min in Redis; drives "seen" filtering and counters                                                                  |
| `VideoShare`                       | PK id; `userId` SetNull                              | Append-only; anonymised on purge; counters not decremented                                                                                                           |
| `VideoFeedback`                    | Composite PK                                         | "Not interested": authoritative user decision; cascade                                                                                                               |
| `UserCategoryAffinity`             | Composite PK                                         | **Derived** feature (decays, rebuildable)                                                                                                                            |

### Messaging and notifications

| Entity                                                                  | Notes                                                                                                                                               |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Conversation`, `ConversationParticipant`, `Message`, `MessageDeletion` | Participants only; moderators cannot read bodies; chat media is private and served through signed URLs; purge deletes conversations the user was in |
| `Notification`                                                          | Recipient only; cascade; unread count is an indexed `COUNT` (no cache)                                                                              |

### Search

| Entity          | Notes                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Search "index"  | **There is no separate index.** Trigram GIN indexes (`pg_trgm`, `unaccent`) on the source tables, so deleted or private content disappears from results transactionally ([SEARCH.md](SEARCH.md)) |
| `SearchHistory` | Per user, user-clearable, cascade                                                                                                                                                                |
| `SearchEvent`   | Analytics, `userId` SetNull, 30-day retention                                                                                                                                                    |

### Trust and safety, governance

| Entity                                                                                                   | Notes                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Report`, `ModerationCase`, `AutoFlag`, `ModerationRule`, `ModerationAction`, `ModerationNote`, `Appeal` | Polymorphic `(targetType, targetId)` without FK: purge cleans these explicitly. `ModerationAction` and `ModerationNote` are **immutable** (RESTRICT on moderator) and drive the tombstone path. Appeals have a 30-day window |
| `VerificationRequest`                                                                                    | Documents live under `verification/<userId>/` (private) and are deleted on purge                                                                                                                                             |
| `AuditLog`                                                                                               | Append-only; `actorId` SetNull; `ip`/`userAgent` scrubbed on purge; never contains secrets (redaction in the logger)                                                                                                         |
| `AppSetting`                                                                                             | Feature flags; cached 60 s, invalidated on write                                                                                                                                                                             |
| `UserDailyActivity`                                                                                      | Composite PK (`userId`, `day`); DAU/MAU/retention; cascade                                                                                                                                                                   |
| `AnalyticsEvent`                                                                                         | No FKs by design (survives content deletion; purge anonymises `userId`); `id` = idempotency key; 90 days                                                                                                                     |

### Organisations and tenancy

Not implemented, by decision: see [ADR 0012](../decisions/0012-defer-organization-tenancy.md). Individuals never
belong to a tenant. The ADR defines the boundary and the checklist for adding organisations.

## 3. Consistency rules

1. Any user-visible state change (like, follow, comment, moderation outcome) is committed to PostgreSQL in one
   transaction together with its counters **before** any cache invalidation, event or notification is emitted.
   Side effects are best-effort and retryable.
2. Derived stores (Redis, `analytics_events`, aggregates, affinities) can be lost without data loss. Each is rebuilt
   from PostgreSQL or regenerates on demand.
3. The client is not trusted for engagement: counters change only through authenticated server writes. View counting
   is server-deduplicated. `POST /events` normalises and allow-lists properties, stamps `receivedAt`, and is never used
   to change counters.
4. Idempotency keys: composite PKs (relationships), `eventId` (events), deterministic job ids (processing),
   conditional state transitions (`processingStatus`).

## 4. Deletion across systems (verified deletion)

| System         | What happens on account purge                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL     | One transaction (see [DATABASE.md](DATABASE.md#account-deletion-post-medelete--purge)); covered by `test/account-purge.e2e-spec.ts`                                             |
| Object storage | Per-user and per-video prefixes deleted after commit, best-effort; failures are logged with the key and never roll back the purge                                               |
| CDN            | Objects expire with their cache TTL. Signed media URLs stop working once the object is gone                                                                                     |
| Redis          | Account-state cache invalidated; other keys are short-TTL and expire within minutes                                                                                             |
| Search         | Same tables, so deletion is immediate                                                                                                                                           |
| Analytics      | `analytics_events.userId` anonymised in the purge transaction; rows expire within 90 days                                                                                       |
| Backups        | Logical dumps are kept for 14 days (`BACKUP_RETENTION_DAYS`); a restored backup must re-run the purge for accounts in `audit_logs` `account.purged` entries newer than the dump |
