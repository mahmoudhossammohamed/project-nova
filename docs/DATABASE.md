# Database

PostgreSQL 16 with Prisma 7 (`services/api/prisma/schema.prisma`, driver adapter `@prisma/adapter-pg`). The schema
is the single source of truth: **46 tables**, UUIDv7 primary keys, `snake_case` plural table names (`@@map`),
`camelCase` columns. This page is the overview; the rules every module must follow (counters, pagination, migrations,
cache keys, purge procedure) are in [`architecture/DATABASE.md`](architecture/DATABASE.md).

## Entity-relationship overview

The diagram shows the main entities and their ownership. Relationship tables (likes, saves, follows, …) are drawn as
relations, not boxes. Every `User`-owned row is removed (`ON DELETE CASCADE`) when the account is purged; history that
must survive is anonymised (`SET NULL`).

```mermaid
erDiagram
    USER ||--|| PROFILE : has
    USER ||--|| USER_SETTINGS : has
    USER ||--o{ REFRESH_TOKEN : "sessions (families)"
    USER ||--o{ DEVICE_TOKEN : "push devices"
    USER ||--o{ MEDIA_ASSET : uploads
    USER ||--o{ VIDEO : authors
    USER ||--o{ PROJECT : owns
    USER ||--o{ STORY : posts
    USER ||--o{ FOLLOW : "follower / following"
    USER ||--o{ BLOCK : "blocker / blocked"
    USER ||--o{ NOTIFICATION : receives
    USER ||--o{ CONVERSATION_PARTICIPANT : joins
    USER ||--o{ REPORT : files
    CATEGORY ||--o{ VIDEO : classifies
    VIDEO ||--o{ COMMENT : has
    COMMENT ||--o{ COMMENT : "replies"
    VIDEO }o--o{ HASHTAG : "video_hashtags"
    VIDEO ||--o{ VIDEO_LIKE : "likes / saves / shares / views"
    PROJECT ||--o{ PROJECT_IMAGE : shows
    PROJECT }o--o{ VIDEO : "project_videos"
    STORY ||--o{ STORY_VIEW : "seen by"
    CONVERSATION ||--o{ CONVERSATION_PARTICIPANT : has
    CONVERSATION ||--o{ MESSAGE : contains
    MESSAGE ||--o{ MESSAGE_DELETION : "deleted for"
    MODERATION_CASE ||--o{ REPORT : "user reports"
    MODERATION_CASE ||--o{ AUTO_FLAG : "rule flags"
    MODERATION_CASE ||--o{ MODERATION_ACTION : decisions
    MODERATION_CASE ||--o{ MODERATION_NOTE : notes
    MODERATION_ACTION ||--o{ APPEAL : "appealed by users"
    USER ||--o{ VERIFICATION_REQUEST : requests
    USER ||--o{ AUDIT_LOG : "acts (SET NULL on purge)"

    USER {
        uuid id PK
        string email UK
        string username UK
        enum role "USER MODERATOR ADMIN SUPER_ADMIN"
        enum status "ACTIVE SUSPENDED BANNED PENDING_DELETION DELETED"
        bool isPrivate
        datetime deletionScheduledAt
    }
    VIDEO {
        uuid id PK
        uuid authorId FK
        enum visibility "PUBLIC FOLLOWERS PRIVATE"
        enum processingStatus
        enum moderationStatus
        int likesCount
        int commentsCount
        datetime deletedAt
    }
    COMMENT {
        uuid id PK
        uuid videoId FK
        uuid parentId FK
        int likesCount
        datetime deletedAt
    }
    CONVERSATION {
        uuid id PK
        uuid lastMessageId FK
    }
    MESSAGE {
        uuid id PK
        uuid conversationId FK
        uuid senderId FK
        string clientMessageId "unique per sender"
    }
    MODERATION_CASE {
        uuid id PK
        string targetType
        uuid targetId "polymorphic, no FK"
        int reportsCount
    }
    STORY {
        uuid id PK
        uuid authorId FK
        datetime expiresAt
    }
```

## Tables by area

| Area               | Tables                                                                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity           | `users`, `profiles`, `user_settings`, `refresh_tokens`, `auth_tokens`, `device_tokens`                                                        |
| Media              | `media_assets` (every upload: owner, purpose, MIME, size, state)                                                                              |
| Video              | `videos`, `categories`, `hashtags`, `video_hashtags`                                                                                          |
| Video interactions | `video_views`, `video_likes`, `video_saves`, `video_shares`                                                                                   |
| Comments           | `comments`, `comment_likes`                                                                                                                   |
| Social graph       | `follows`, `follow_requests`, `blocks`                                                                                                        |
| Portfolio          | `projects`, `project_images`, `project_videos`, `project_likes`, `portfolio_links`                                                            |
| Stories            | `stories`, `story_views`                                                                                                                      |
| Messaging          | `conversations`, `conversation_participants`, `messages`, `message_deletions`                                                                 |
| Notifications      | `notifications`, `device_tokens`                                                                                                              |
| Discovery          | `search_history`, `search_events`, `user_category_affinities`                                                                                 |
| Moderation         | `moderation_cases`, `reports`, `auto_flags`, `moderation_rules`, `moderation_actions`, `moderation_notes`, `appeals`, `verification_requests` |
| Platform           | `audit_logs`, `app_settings` (feature flags), `user_daily_activity` (analytics)                                                               |

## Indexes and constraints

- Foreign keys that are filtered or joined on are indexed; relationship tables are indexed in both directions.
- Time-ordered lists have a composite index `(<filter columns>, createdAt, id)` that matches the keyset cursor; there
  is no `OFFSET` on user-facing lists.
- Trigram GIN indexes (`pg_trgm`, with `unaccent`) serve `ILIKE '%q%'` search on usernames, display names, captions,
  hashtags, categories and project names.
- `CHECK (… >= 0)` constraints guard every denormalised counter; composite primary keys make duplicate likes/follows
  impossible. These live in the baseline migration SQL (`prisma/sql/constraints.sql`).
- Query plans and measured numbers: [`architecture/PERFORMANCE.md`](architecture/PERFORMANCE.md).

## Migrations

Migrations are the only way the schema changes in every environment (`db push` is not used anywhere).

| Task                                | Command (from the repository root)                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------- |
| Apply pending migrations            | `npm run prisma:migrate:deploy -w @nova/api` (production: the one-shot `migrate` job) |
| Create a migration while developing | `npm run prisma:migrate:dev -w @nova/api -- --name <change>`                          |
| Prove migrations ≡ `schema.prisma`  | `npm run prisma:migrate:verify -w @nova/api` (CI runs it)                             |
| Seed categories, settings, admin    | `npm run prisma:seed -w @nova/api` (idempotent)                                       |

Applied migrations: `20261220000000_init` (baseline incl. extensions, trigram indexes, counter constraints) and
`20261221000000_comments_created_idx`. Never edit an applied migration; add a new one. Prefer additive,
backwards-compatible changes (add column → deploy code → backfill → add constraint) so the previous API version keeps
working while the `migrate` job runs ahead of a rolling restart.

## Counters

Counters (`likesCount`, `commentsCount`, `followersCount`, `videosCount`, …) are changed atomically in the same
transaction as the interaction row, only when that row really changed, and are protected by `CHECK >= 0`. Views and
shares are append-only event rows whose aggregate counters survive account deletion. Semantics, the transaction
pattern and the test oracle: [`architecture/DATABASE.md`](architecture/DATABASE.md#counters).

## Deletion and privacy

- Content (videos, comments, projects) is **soft-deleted** (`deletedAt`); read paths exclude it.
- Account deletion is a grace-period workflow (`ACCOUNT_DELETION_GRACE_DAYS`, default 14) followed by an idempotent,
  transactional purge (maintenance job `delete-expired-accounts`): counters on other users' data are corrected,
  foreign keys cascade, rows that must survive (moderation history) are anonymised/tombstoned, storage objects are
  removed best-effort afterwards. Step-by-step description: [`architecture/DATABASE.md`](architecture/DATABASE.md#account-deletion-post-medelete--purge).
- Private messages are readable only by their participants; admin tools never expose bodies.
- **Backups contain personal data**: restore them only into environments with production-grade access control, and
  remember that a restore resurrects accounts purged after the backup was taken (re-run the purge job after a
  restore and keep retention short, e.g. 14 days, which bounds this window).

## Backups and restore

PostgreSQL holds the system of record; Redis only holds caches, rate-limit buckets and in-flight jobs; media lives in
object storage.

```bash
# nightly logical backup (pg_dump -Fc, sha256, retention, optional off-site hook)
infrastructure/deployment/backup-postgres.sh
# prove the newest dump restores: scratch database → verify → drop
infrastructure/deployment/restore-drill.sh
# real restore (stop api/worker/admin first)
infrastructure/deployment/restore-postgres.sh backups/nova-nova-<stamp>.dump --yes
```

Details, scheduling, point-in-time recovery for managed databases and the drill record are in
[`DEPLOYMENT.md`](DEPLOYMENT.md#backups-and-restore).

## Redis

Keys, TTLs and what is intentionally _not_ in PostgreSQL: [`architecture/DATABASE.md`](architecture/DATABASE.md#redis-what-is-not-in-postgresql).
