# API development guide

For engineers adding feature modules to `services/api`. Read `services/api/README.md` first (setup and scripts)
and `docs/api/API_CONTRACT.md` (the binding HTTP contract). This guide lists the shared building blocks and the
rules that keep every module consistent.

## The rules (short version)

1. **Contract first.** Paths, view models, error codes and status codes come from `API_CONTRACT.md` and
   `@nova/shared-contracts` (`ErrorCode`, `QUEUES`, `JOBS`, `PAGINATION`, `ROLE_PERMISSIONS`, …). Do not
   invent codes; additive changes go to the contract and shared-contracts together.
2. **Every route declares its auth mode.** Authentication is on by default; use `@Public()`,
   `@OptionalAuth()`, `@RequirePermissions(...)`, `@AllowRestricted()` explicitly.
3. **Never re-implement visibility.** Read paths combine `VisibilityService` builders with `AND: [...]`.
4. **No N+1.** Resolve viewer relations with `RelationshipsService.getRelations(viewerId, ids)` /
   `UserPresenter.toSummary(users, viewerId)` for whole lists, and media URLs with `MediaUrlService.urls(keys)`.
5. **Counters change in the same transaction** as the row that causes them (see DATABASE.md).
6. **Throw `ApiException`**, never return ad-hoc error bodies. Do not leak whether hidden content exists
   (answer `404`).
7. **Lists are cursor-paginated** (`CursorPageQueryDto` + keyset helpers); admin lists use `AdminPageQueryDto`.
8. **Document and test.** Swagger decorators on every endpoint, unit tests for pure logic, e2e tests for
   behaviour; re-export the OpenAPI document.
9. **Never log or audit secrets**, tokens, passwords or message bodies.

## Request lifecycle

```
request → request id + pino → CORS/Helmet → body parser (BODY_LIMIT) → ValidationPipe (whitelist,
forbidNonWhitelisted, transform) → guards: FeatureFlag → JwtAuth → Throttler → Permissions → controller
→ service → Prisma / Redis / queues → response (or AllExceptionsFilter → error envelope)
```

Global prefix `api`, URI version `v1` (`/api/v1/...`). Controllers are declared without prefix/version:
`@Controller('videos')`. Health lives at `/health/live` and `/health/ready` (unprefixed, unversioned).

## Building blocks

Import from the barrel of each folder (paths relative to `services/api/src`). Infrastructure modules are
`@Global()`; just inject.

### Authentication and authorisation – `common/auth`

| Export                                  | Use                                                                               |
| --------------------------------------- | --------------------------------------------------------------------------------- |
| `@Public()` / `@OptionalAuth()`         | anonymous / optionally authenticated routes (`@CurrentUser()` may be `undefined`) |
| `@CurrentUser()` / `@CurrentUser('id')` | injects `AuthUser { id, role, status, sessionId, emailVerified }`                 |
| `@RequirePermissions(Permission...)`    | needs all permissions of the user's **current** role (`ROLE_PERMISSIONS`)         |
| `@AllowRestricted()`                    | reachable by SUSPENDED / BANNED / PENDING_DELETION accounts                       |
| `@RequireVerifiedEmail()`               | needs a verified email                                                            |
| `RequireFeature` (`common/auth`)        | `@RequireFeature(APP_SETTING_KEYS.STORIES_ENABLED)` → `404 FEATURE_DISABLED`      |
| `AccountStateService`                   | `invalidate(userId…)`, `markSessionsRevoked(ids)`, `load(userId)`                 |

```ts
@ApiTags('Videos')
@Controller('videos')
export class VideosController {
  @OptionalAuth()
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user?: AuthUser) {
    return this.videos.get(id, user?.id ?? null);
  }

  @RequirePermissions(Permission.MODERATION_REVIEW)
  @Post(':id/takedown')
  takedown(@CurrentUser() admin: AuthUser, @Param('id') id: string) {}
}
```

**Whoever changes a user's `status`, `role`, `suspendedUntil` or `emailVerifiedAt` must call
`AccountStateService.invalidate(userId)`** (and `markSessionsRevoked` for revoked sessions); otherwise the
change takes up to 10 s to apply. See AUTHENTICATION.md.

### Errors – `common/errors`

```ts
throw ApiException.notFound('Video not found');
throw ApiException.forbidden('Comments are disabled', ErrorCode.FORBIDDEN);
throw ApiException.conflict('Already following', ErrorCode.CONFLICT);
throw new ApiException(422, ErrorCode.VALIDATION_FAILED, 'Message', [
  { field: 'title', message: '…' },
]);
```

`AllExceptionsFilter` (global) turns every error into
`{ statusCode, code, message, details?, requestId, timestamp, path }`: `ApiException` as given, class-validator
errors → `400 VALIDATION_FAILED` with `details: [{ field, message }]`, Prisma `P2002` → `409 CONFLICT`,
`P2025` → `404 NOT_FOUND`, throttling → `429 RATE_LIMITED` + `Retry-After`, malformed JSON → `400`, anything
unknown → `500 INTERNAL_ERROR` without internals (details go to the log with the request id).

### Validation – `common/validation`

`@IsValidUsername()`, `validatePasswordPolicy` / `assertPasswordPolicy`, `normalizeUsername`, `normalizeEmail`,
`checkUsername`, `RESERVED_USERNAMES`, and the DTO transforms in `transforms.ts` (trim, lowercase, tag lists).
DTOs use `class-validator` + `class-transformer` and `@ApiProperty`; the global pipe whitelists and rejects
unknown properties.

### Pagination – `common/pagination`

- `CursorPageQueryDto` (`cursor?`, `limit` 1..50 default 20) → `Page<T> = { items, nextCursor }`.
- `keysetQuery`, `toCursorPage`, `paginateKeyset`, `encodeKeysetCursor/decodeKeysetCursor` for `(createdAt, id)`
  ordering (example in DATABASE.md). `encodeCursor/decodeCursor(raw, guard)` for custom sort keys; invalid
  cursors answer `400`.
- `AdminPageQueryDto` (`page`, `pageSize ≤ 100`, `sort`, `order`, `q`), `adminPageArgs`, `toAdminPage`,
  `resolveSort(sort, order, allowedColumns, fallback)` (safe `orderBy` from a user-supplied column) →
  `AdminPage<T>`.
- Swagger: `@ApiCursorPageResponse(Model)`, `@ApiAdminPageResponse(Model)` (`common/swagger`).

### Privacy – `common/privacy`

`VisibilityService` (`videoVisibleWhere`, `videoAudienceWhere`, `videoOwnerWhere`, `projectVisibleWhere`,
`storyVisibleWhere`, `commentVisibleWhere`, `userVisibleWhere`, `getUserAccess`, `canViewUserContent`) and
`RelationshipsService` (`getRelations`, `getRelation`, `isBlockedEitherWay`, `isFollowing`,
`getBlockedUserIds`, `invalidateBlockCache`). Rules: PRIVACY_AND_VISIBILITY.md.

```ts
const q = keysetQuery<Prisma.VideoWhereInput, Prisma.VideoOrderByWithRelationInput>({
  cursor,
  limit,
});
const rows = await this.prisma.video.findMany({
  where: { AND: [this.visibility.videoVisibleWhere(viewerId), { authorId }, q.where] },
  orderBy: q.orderBy,
  take: q.take,
  select: videoSelect,
});
return toCursorPage(
  rows,
  q,
  (r) => ({ time: r.createdAt, id: r.id }),
  (r) => this.toView(r, viewerId),
);
```

Single-entity reads: query with the builder and throw `404` when nothing matches. After a block/unblock the
social module calls `RelationshipsService.invalidateBlockCache(a, b)`.

### Presenters and media – `common/presenters`, `common/media`

- `UserPresenter.toSummary(users, viewerId?)`, `toSummaryOne`, `summariesByIds`, `toProfileView`,
  `toMeView`; load rows with the exported `userSummarySelect` / `userProfileSelect` / `userMeInclude`.
  Use `toSummary` whenever a response embeds users (comments, feed items, followers, messages…).
- `MediaUrlService.url(key, ttl?)`, `urls(keys[])` (de-duplicated `Map`), `prefixReadUrl(prefix, entryKey)` –
  public keys become public URLs, private keys (`isPrivateKey`) short-lived signed URLs. **Store keys in
  the database, never URLs.** `STORAGE_PROVIDER` (`common/media`) injects the raw `@nova/storage`
  `StorageProvider` for uploads/deletes; never implement providers in the API.

### Videos – `modules/videos` (exported building blocks)

- **`VideoPresenter`** is _the_ way to return videos (`VideoViewDto`: author summary, caption, hashtags,
  localised category, sound, playback URLs, stats, viewer flags). Load rows with the exported
  `videoViewInclude` and call `toViews(rows, viewerId, { locale })` (or `toView`, or `viewsByIds(ids, viewerId)`
  which keeps the input order and silently drops ids that are not visible). It batches everything
  (authors via `UserPresenter`, like/save/follow flags, media URLs): **one query per list, never per video**.
  Playback URLs are minted per response: public + published + not moderated → stable public/CDN URLs;
  anything else → prefix-signed URLs; videos that are not `READY` have none. The presenter does not filter:
  always query with `VisibilityService.videoVisibleWhere(viewerId)`.
- **`VideoListingService.latest|trending(viewerId, where, { cursor, limit, locale })`** returns a visibility
  filtered keyset page through the presenter; feature modules only add their own `where`
  (category, hashtag, author, …). Reuse it for new video lists instead of writing another query.
- `VIDEO_VIEWS_PORT` (`common/ports`) is bound to `VideoPresenter`, so messaging/share/search get the same view
  through `FeaturePortsService.videoViews`.
- **Upload ownership**: `MediaAssetsService.claim(userId, uploadId|key, purpose)` (media module) proves the
  key belongs to the caller, has the purpose and is `UPLOADED`; call it before storing any key. `release`
  deletes an asset and its object.
- **Publish hook**: inject `VideoEventsService` and call `onPublished(handler)` in `onModuleInit` (follower
  notifications, search indexing, analytics). Handlers run after the commit with `{ videoId, authorId, trigger,
publishedAt }`; failures are logged and never fail the request. No follower fan-out is implemented by default.
- `AffinityService.bump(userId, categoryId, delta, tx?)` feeds `UserCategoryAffinity` (used by the feed).
- Hashtag rules: `normalizeHashtag`, `collectHashtags(caption, explicit, max)`; counters are maintained in the
  same transaction as the video change (`VideoHashtagsService.replace/decrement`).
- **Internal callbacks** (`/internal/*`, `X-Internal-Token`, constant-time) are in the Swagger tag `Internal`
  and applied idempotently by `VideoProcessingService`; a result for a deleted video answers `410`.

### Feature ports – `common/ports`, `common/notifications-port`

Social features call modules owned by other teams through injection tokens, resolved lazily by
`FeaturePortsService` (`ModuleRef.get(token, { strict: false })`), so a missing implementation never breaks boot:

| Token                                                                                             | Implemented by                  | When unbound                                          |
| ------------------------------------------------------------------------------------------------- | ------------------------------- | ----------------------------------------------------- |
| `NOTIFICATIONS_PORT` (`notify(NotifyInput)`)                                                      | `notifications` module (global) | no-op                                                 |
| `REPORTS_PORT` (`submit(ReportSubmission) → { id }`; throw `409 ALREADY_REPORTED` for duplicates) | `moderation` module             | report is dropped with a warning, returns a random id |
| `VIDEO_VIEWS_PORT` (`viewsByIds(ids, viewerId)`, no visibility check)                             | `VideoPresenter` (`videos`)     | throws (profiles/projects need it)                    |

Events emitted by `social`, `comments` and `projects` (`entityType`): `NEW_FOLLOWER`, `FOLLOW_REQUEST`,
`FOLLOW_REQUEST_ACCEPTED` (`user`/`follow_request`), `COMMENT`, `COMMENT_REPLY`, `COMMENT_LIKE`, `MENTION`
(`comment`; at most one notification per recipient: reply > mention > comment) and `PROJECT_LIKE` (`project`).
Exports for other modules: `UserAccessService` (profile access rules), `ProjectPresenter` + `projectSelect`
(`ProjectView`), `CommentsService`.

### Settings and feature flags – `common/settings`

`AppSettingsService.get/getBoolean/getNumber/getString(key)` (keys: `APP_SETTING_KEYS`, defaults from env/
definitions, 60 s cache, wrong stored type falls back to the default), `set(key, value, updatedById)`
(validates, invalidates the cache), `@RequireFeature(key)`. `GET /config` (public) exposes the client-visible
subset. Add new settings in `setting-definitions.ts` (type, default, validation) and the seed.

### Audit – `common/audit`

`AuditService.log({ actorId, actorRole, action, entityType, entityId, metadata, ip, userAgent })` (best effort,
never throws) and `logWithin(tx, entry)` (atomic with the change; use for admin mutations).
`@ClientMeta()` injects `{ ip, userAgent }`; `@Audit({ action, entityType, entityIdParam })` records after a
handler succeeds. Secret-looking metadata keys are redacted defensively; do not rely on that – never pass
secrets. Name actions `domain.verb` (`admin.user.suspend`).

### Mail – `common/mail`

`MailService.send(template, to, locale, variables)` enqueues on the `mail` queue (never throws; returns
`false` on failure). Templates (EN/AR): `verify-email`, `reset-password`, `account-deletion-scheduled`,
`account-deletion-cancelled`, `moderation-notice`, `email-change`. Add templates in `mail.templates.ts`
(plus the contract's `SendMailJobData['template']`). Tests read mail through `MailOutbox` (`ctx.outbox`).

### Queues and scheduled work – `common/queues`, `common/maintenance`

- `QueuesService.queue(QUEUES.X)` returns a BullMQ producer with `DEFAULT_JOB_OPTIONS`; the connection and the
  `QUEUE_PREFIX` are shared. Processors use `@Processor(QUEUES.X)` (`@nestjs/bullmq`).
- Recurring work: implement `MaintenanceTaskHandler` and decorate with `@MaintenanceTask({ job: JOBS.X })`
  then add the provider to your module. The scheduler registers `JOBS` schedules idempotently at boot
  (`maintenance.schedules.ts`), runs every handler of a job and fails the job if any handler failed.
  Handlers must be idempotent and safe to run concurrently on several instances (use `RedisService.tryLock`).

### Redis – `common/redis`

`RedisService` (`client`, `createConnection`, `tryLock(key, ttlMs)` → release function or `null`) and
`CacheService` (`get/set/del/remember` with JSON and TTL). Namespace keys by module (`videos:trending:…`).

### Throttling – `common/throttling`

Default limit applies everywhere. Add `@ThrottlePreset('auth')` (strict, per IP) or `'sensitive'` (per user)
to credential/e-mail/delete style routes. `@SkipThrottle()` only for health checks.

### Configuration – `config`

Inject `AppConfigService` (typed, validated; `config.jwt`, `config.auth`, `config.mail`, `config.uploads`, `config.throttle`, …).
Never read `process.env` in modules. New variables: add to `env.schema.ts`, the typed config, `.env.example` and
the README table.

## Writing a controller

```ts
@ApiTags('Comments')
@ApiBearerAuth() // security is also applied automatically from the guard metadata
@Controller('videos/:videoId/comments')
export class CommentsController {
  @OptionalAuth()
  @Get()
  @ApiOperation({ summary: 'List comments of a video' })
  @ApiCursorPageResponse(CommentViewDto)
  @ApiErrorResponse(404, 'Video not found or not visible')
  list(
    @Param('videoId', ParseUUIDPipe) videoId: string,
    @Query() query: CursorPageQueryDto,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.comments.list(videoId, query, user?.id ?? null);
  }
}
```

The OpenAPI post-processor adds the standard error responses (400/401/403/429/500), the bearer requirement
from the auth decorators, and the error envelope schema; document additional statuses with
`@ApiErrorResponse(status, text)`. Use `@HttpCode` for non-default status codes (`204` for deletes).

## Testing

- **Unit tests** (`src/**/*.spec.ts`, `npm test`): pure logic – no database, no network.
- **E2E tests** (`test/*.e2e-spec.ts`, `npm run test:e2e`): the full Nest app against real PostgreSQL
  (`nova_api_test`) and Redis (DB 2). Helpers in `test/helpers`:

```ts
let ctx: TestApp;
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(() => ctx.close());
beforeEach(() => resetDb(ctx)); // TRUNCATE … CASCADE + redis flushdb + outbox/storage reset

it('…', async () => {
  const { user, accessToken } = await createLoggedInUser(ctx); // verified, ACTIVE
  const { user: other } = await createUser(ctx, { isPrivate: true });
  const res = await auth(ctx.http.get('/api/v1/me'), accessToken).expect(200);
  const mail = await ctx.outbox.waitFor({ to: user.email, template: 'verify-email' });
  expect(mail.meta.variables.token).toBeDefined();
});
```

`createTestApp({ env, storage, providers, controllers, customize })` overrides configuration or providers;
`ctx.storage` is an in-memory `StorageProvider`; `ctx.get(Service)` resolves providers; `ctx.accountState`
must be used to invalidate the 10 s account-state cache after you edit a user's status/role directly in the
database (`await ctx.accountState.invalidate(userId)`). `test/helpers/counters.ts` is the counter oracle:
`expect(await counterMismatches(ctx)).toEqual({})` at the end of a test that touches counters compares every
denormalised counter with the base tables (`syncCounters` repairs them for fixtures that insert rows directly).

- Throttling tests set `TRUST_PROXY=1` and an `x-forwarded-for` header to get an isolated bucket per test.
- Avoid timing-dependent assertions: drive time through explicit DB values (`expiresAt`, `suspendedUntil`)
  rather than sleeping.
- A suite that does not exit: run it with `--detectOpenHandles`.

## Pre-merge checklist

```bash
npm run format -w @nova/api && npm run lint -w @nova/api && npm test -w @nova/api && npm run test:e2e -w @nova/api
npm run openapi:export -w @nova/api      # commit packages/shared-contracts/openapi.json when it changed
```

- Endpoints match the contract (status codes, error codes, shapes) and are documented in Swagger.
- Every read path uses the visibility builders; lists are paginated with a bounded `limit`.
- Counters are transactional; new `User` foreign keys are covered by the purge procedure (DATABASE.md).
- New env variables are in `env.schema.ts`, `.env.example` and README.
