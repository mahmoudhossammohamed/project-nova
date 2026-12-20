# Database conventions

PostgreSQL 16 + Prisma 7 (`services/api/prisma/schema.prisma`, driver adapter `@prisma/adapter-pg`). The schema
is the single source of truth for the data model; this document explains the conventions every module must
follow.

## Setup and tooling

| Task                        | Command (workspace `@nova/api`)                               |
| --------------------------- | ------------------------------------------------------------- |
| Generate the client         | `npm run prisma:generate` (also part of `npm run build`)      |
| Apply the schema (dev/test) | `npm run prisma:push` (`prisma db push`, uses `DATABASE_URL`) |
| Seed                        | `npm run prisma:seed`                                         |

- The generated client lives in `src/generated/prisma` (git-ignored; import from
  `../generated/prisma/client`). The connection URL is configured in `prisma.config.ts`, the pool in
  `PrismaService` (`DATABASE_POOL_MAX`).
- Databases: `nova_api_dev` for development, `nova_api_test` for e2e tests (the test harness refuses any
  database whose name does not end in `_test` before it truncates tables).
- **Migrations** are not committed yet: `prisma db push` is used during development. Before the first
  deployment the integrator generates the baseline with `prisma migrate dev --name init` and production uses
  `prisma migrate deploy`.
- Schema changes are **additive** while several modules are developed in parallel. Never rename or drop a
  column without coordinating with every module that uses it.
- Always access the database through the injected `PrismaService` (`src/database`), never a second client.
  Use `PrismaExecutor` (`PrismaService | Prisma.TransactionClient`) as parameter type for helpers that work
  both inside and outside a transaction.

## Naming and identifiers

- Tables are `snake_case` plurals (`@@map`), columns stay `camelCase`, enums are `UPPER_SNAKE`.
- Primary keys are **UUIDv7** (`@default(uuid(7))`): globally unique, time-ordered, good index locality, and
  safe to expose in URLs. Clients treat ids as opaque strings.
- Timestamps are `timestamp(3)` (millisecond precision) – the pagination cursor relies on that.
- Composite primary keys (`@@id([userId, videoId])`) are used for pure relationship rows (likes, saves,
  follows, blocks) so duplicates are impossible; catch `P2002` and treat it as "already done".
- Soft delete: `deletedAt` for user-visible content (videos, comments, projects). Visibility builders
  already exclude soft-deleted rows.
- Polymorphic targets (reports, moderation cases) use `(targetType, targetId)` with application-level
  integrity – there is no foreign key, so purge/removal code must clean them up explicitly.

## Counters

Denormalised counters (`likesCount`, `commentsCount`, `followersCount`, …) are changed **in the same
transaction** as the row that causes the change:

```ts
await this.prisma.$transaction(async (tx) => {
  const created = await tx.videoLike.createMany({
    data: { userId, videoId },
    skipDuplicates: true,
  });
  if (created.count === 1) {
    await tx.video.update({ where: { id: videoId }, data: { likesCount: { increment: 1 } } });
  }
});
```

Rules:

1. Increment/decrement **atomically** (`{ increment: n }`), never read-modify-write in application code.
2. Only touch the counter when the interaction row really changed (use `createMany({ skipDuplicates })`,
   `deleteMany` and check `count`) – that keeps retried/duplicate requests idempotent.
3. Decrements must never go negative; when a raw statement is needed use `GREATEST(col - n, 0)`.
4. Counter semantics (the "oracle" used by the tests in `test/helpers/counters.ts`):
   - `comments.count` of a video = comments that are **not soft-deleted and not `REMOVED`** by moderation;
   - `profile.likesReceived` = sum of `likesCount` over the author's **non-deleted** videos;
   - `hashtags.videosCount` = non-deleted videos using the tag;
   - `followersCount` / `followingCount` = accepted `Follow` rows (requests do not count).
5. Views and shares are append-only event rows (`VideoView`, `VideoShare`); their counters are statistical
   and survive account deletion (see below).

## Pagination

- **Public/mobile lists** use opaque **cursor (keyset) pagination** `(createdAt, id)` – stable under
  concurrent inserts and O(log n) with an index on the sort columns. Never use `OFFSET` for user-facing lists.
- **Admin lists** use `page` / `pageSize ≤ 100` / `sort` / `order` / `q` (`AdminPageQueryDto`).
- Helpers live in `src/common/pagination`:

```ts
const q = keysetQuery<Prisma.VideoWhereInput, Prisma.VideoOrderByWithRelationInput>({
  cursor: dto.cursor,
  limit: dto.limit, // clamped to 1..50, default 20
});
const rows = await this.prisma.video.findMany({
  where: { AND: [this.visibility.videoVisibleWhere(viewerId), q.where] },
  orderBy: q.orderBy,
  take: q.take, // limit + 1: the extra row tells whether another page exists
});
return toCursorPage(rows, q, (row) => ({ time: row.createdAt, id: row.id }), toVideoView);
```

- The cursor is base64url JSON (`{t: epoch-ms, i: id}`), at most 512 characters; garbage or tampered cursors
  answer `400 VALIDATION_FAILED` before touching the database. For other sort keys (e.g. trending score) build
  a custom payload with `encodeCursor` / `decodeCursor(raw, guard)`.
- Back every paginated query with a composite index that starts with the filter columns and ends with
  `(createdAt, id)`.

## Indexes

- Foreign keys that are filtered or joined on have indexes; relationship tables are indexed by both
  directions (`followerId`, `followingId`).
- Lists ordered by time need `(<filter>, createdAt, id)`; check new queries with `EXPLAIN` against realistic
  volumes before shipping.
- Search-specific indexes (e.g. trigram) belong to the search module and are not part of the foundation schema.

## Redis (what is _not_ in PostgreSQL)

| Prefix / key              | Purpose                                   | TTL                           |
| ------------------------- | ----------------------------------------- | ----------------------------- |
| `auth:state:<userId>`     | account-state snapshot for `JwtAuthGuard` | 10 s                          |
| `auth:sess-revoked:<sid>` | revoked session marker (access tokens)    | access TTL + 60 s             |
| `auth:login-fail:*`       | failed-login counters                     | failure window                |
| `app-settings:all`        | cached `AppSetting` values                | 60 s (+ invalidated on write) |
| `blocked-ids:<userId>`    | blocked user ids (both directions)        | 30 s                          |
| `purge:<userId>`          | purge lock                                | short                         |
| throttler storage         | rate-limit buckets                        | per policy                    |
| `<QUEUE_PREFIX>:*`        | BullMQ queues (default prefix `bull`)     | –                             |

PostgreSQL is always the source of truth; losing Redis only costs cache warmth and in-flight jobs.
Use `CacheService` / `RedisService` for new keys and **namespace them by module**.

## Messages and privacy

Messages are readable only by the participants of their conversation. Admin and moderation endpoints never
expose message bodies, and the data export contains message counts only. Media sent in chat lives under
private keys (`chat/…`) and is only ever returned as short-lived signed URLs. Deleting a conversation
participant's account deletes the conversations they were in (see below).

## Account deletion (`POST /me/delete` → purge)

1. `POST /me/delete` (password confirmed) sets `status = PENDING_DELETION`, `deletionScheduledAt = now +
ACCOUNT_DELETION_GRACE_DAYS`, revokes every session and mails `account-deletion-scheduled`. The profile is
   hidden from everyone immediately.
2. Logging in during the grace period (or `POST /me/delete/cancel`) restores the account.
3. The maintenance job `delete-expired-accounts` (every 30 min, idempotent, Redis lock per user) runs
   `AccountPurgeService` for accounts whose date has passed. Per account, in **one transaction**:
   1. lock the user row (`FOR UPDATE`) and skip if already `DELETED` or not due;
   2. collect the storage prefixes (`avatars|covers|projects|stories|chat|verification/<userId>/`,
      `videos/<videoId>/`) plus asset/message media keys;
   3. **decrement counters of other users' data** that the account contributed to (video likes/saves/comments,
      `profile.likesReceived`, comment replies/likes, project likes, story views, follower/following counts of
      the people they followed or who followed them, `moderation_cases.reportsCount`, `hashtags.videosCount`),
      using `GREATEST(…, 0)`;
   4. delete notifications about the user's content in other users' inboxes, null references that must survive
      (`messages.sharedUserId/sharedProjectId`, `comments.replyToUserId`) and resolve open moderation cases
      about the account as `NO_ACTION`;
   5. scrub `ip`/`userAgent` of `audit_logs` (the rows survive with `actorId = NULL` through `SetNull`);
   6. delete the user – foreign keys cascade to profile, settings, sessions, videos, comments, likes, follows,
      blocks, devices, conversations, messages sent, reports filed and so on;
   7. **tombstone instead of delete** when `RESTRICT` foreign keys (`ModerationAction.moderator`,
      `ModerationNote.author`) still point at the user: email → `deleted-<id>@deleted.invalid`, username →
      `deleted_<random>`, password hash → `'!'`, `status = DELETED`, private, with the dependent rows cascaded
      manually. No PII remains;
   8. write an `account.purged` audit entry.
4. After the commit the account-state cache is invalidated and the storage objects are deleted **best effort**
   (failures are logged and counted, they never roll back the purge).

`VideoShare.userId` and `VideoView.viewerId` are `SetNull` (anonymised); their aggregate counters are
historical and intentionally **not** decremented.

Any new table that references `User` must be added to this procedure's tests: choose
`onDelete: Cascade` for the user's own data, `SetNull` for history that must survive anonymised, and extend
`AccountPurgeService` + `test/account-purge.e2e-spec.ts` when counters on other users' rows are involved.

## Seed data

`prisma/seed.ts` (idempotent) inserts the generic categories (with Arabic names), the default `AppSetting`
rows and, optionally, a SUPER_ADMIN (`SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`; refuses a weak or placeholder
password when `NODE_ENV=production`).
