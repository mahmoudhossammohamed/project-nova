# Admin API view models used by the dashboard

> Companion to [`API_CONTRACT.md`](./API_CONTRACT.md) §3.13. The contract fixes the endpoints, permissions
> and a few field names; this document records the **response shapes and query parameters the admin
> dashboard (`apps/admin`) relies on**, so the `admin` API module and the dashboard agree. The client-side
> source of truth is `apps/admin/src/lib/api/schemas.ts` (zod). Every response is parsed with it, so a
> mismatch surfaces as a visible "unexpected response" error state, never as silently wrong numbers.
>
> If the API differs, change **this document and `schemas.ts` together** (a one-file change on the
> dashboard side) rather than adding adapters.

## 1. Conventions

- Base path `/api/v1`; JSON; bearer access token; errors use the standard envelope
  `{ statusCode, code, message, details?, requestId }` (`code` ∈ shared-contracts `ErrorCode`).
- **Pages** (`AdminPage<T>`): `{ items: T[], page, pageSize, total, totalPages }`. Query: `page` (≥ 1),
  `pageSize` (1..100, default 20), `q` (search), `sort`, `order=asc|desc`.
- Timestamps are ISO-8601 strings (UTC). Counts are non-negative integers. `null` and an omitted key are
  treated identically for every optional field.
- The dashboard sends only the parameters listed here and only the body properties listed in the contract.
  Unknown properties may be rejected with `VALIDATION_FAILED`; the dashboard never sends extras.
- Aggregates must come from real data. The dashboard renders `0`/empty when the API returns `0`/empty and
  never substitutes demo numbers.

`UserMini` = `{ id, username, displayName|null, avatarUrl|null, isVerified }`.

## 2. List endpoints – filters and sort keys

| Endpoint                           | Filters (query)                                                                          | `sort` keys                                                                  |
| ---------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `GET /admin/users`                 | `q` (username, display name, email), `status`, `role`, `verified` (`true`/`false`)       | `createdAt` · `lastActiveAt` · `followersCount` · `videosCount` · `username` |
| `GET /admin/users/:id/activity`    | – (paged)                                                                                | newest first                                                                 |
| `GET /admin/videos`                | `q` (caption, hashtag), `moderationStatus`, `processingStatus`, `categoryId`, `authorId` | `createdAt` · `views` · `likes` · `comments`                                 |
| `GET /admin/comments`              | `q` (body), `moderationStatus`                                                           | `createdAt` · `likesCount`                                                   |
| `GET /admin/categories`            | – (default page size 50)                                                                 | `sortOrder` · `name` · `videosCount` · `updatedAt`                           |
| `GET /admin/hashtags`              | `q`, `isBlocked`                                                                         | `videosCount` · `createdAt` · `tag`                                          |
| `GET /admin/moderation/cases`      | `status`, `targetType`, `assigneeId`, `priority` (exact integer)                         | `priority` · `createdAt` · `reportsCount`                                    |
| `GET /admin/moderation/actions`    | `action` (`ModerationActionType`)                                                        | `createdAt`                                                                  |
| `GET /admin/moderation/rules`      | `type`, `action`, `isActive`                                                             | `name` · `severity` · `createdAt` · `updatedAt`                              |
| `GET /admin/moderation/appeals`    | `status`                                                                                 | `createdAt`                                                                  |
| `GET /admin/verification-requests` | `status`                                                                                 | `createdAt`                                                                  |
| `GET /admin/audit-logs`            | `actorId`, `action`, `entityType`, `from`, `to` (ISO instants)                           | `createdAt` (default `desc`)                                                 |

Analytics endpoints take `from` / `to` as `YYYY-MM-DD` (inclusive, UTC); `growth` also takes
`interval=day|week`. `retention`, `storage` and `processing` take no parameters.

## 3. Response shapes

### Dashboard & analytics

```ts
// GET /admin/dashboard/overview   (flat, as in the contract)
{ totalUsers, activeUsers:{d1,d7,d30}, newUsers:{today,d7,d30}, totalVideos, readyVideos,
  totalViews, totalLikes, totalComments, openReports, openCases, pendingReview,
  processingFailures, storageBytes }

// GET /admin/analytics/growth     → bare array (not wrapped)
[{ date, newUsers, newVideos, activeUsers, views }]

// GET /admin/analytics/content
{ series:[{ date, views, likes, comments, shares }],
  topVideos:[{ id, caption, author:UserMini|null, thumbnailUrl|null, views, likes, comments, shares }],
  topCategories:[{ id|null, slug|null, name, videos, views, likes }] }

// GET /admin/analytics/retention  – rates are fractions 0..1 (values > 1 are read as percentages)
{ cohorts:[{ cohortDate, size, d1|null, d7|null, d30|null }] }   // null = cohort too young

// GET /admin/analytics/moderation
{ openReports, pendingAppeals, averageResolutionHours|null,
  casesByStatus:[{ status, count }], openCasesByPriority:[{ priority, count }],
  reportsByReason:[{ reason, count }], resolutions:[{ resolution, count }] }

// GET /admin/analytics/storage
{ totalBytes, byPurpose:[{ purpose: MediaPurpose, bytes, files }],
  processedVideoBytes, processedVideos }   // additive extras; totalBytes includes them

// GET /admin/analytics/processing
{ byStatus:[{ status: ProcessingStatus, count }], averageDurationSeconds|null, failuresLast24h,
  last30Days:{ finished, failureRate|null, rejectionRate|null,          // jobs finished in 30 days
    queueWaitSeconds:{ p50|null, p95|null }, processingSeconds:{ p50|null, p95|null } },
  recentFailures:[{ videoId, caption, author:UserMini|null, error|null, failedAt }] }

// GET /admin/analytics/playback?from=YYYY-MM-DD&to=YYYY-MM-DD   (client events, 90-day retention)
// Quality = { impressions, viewStarts, startRate|null, completionRate|null, skipRate|null,
//             playbackErrors, playbackFailureRate|null, startupMs:{ p50|null, p95|null } }
// Definitions: docs/architecture/EVENTS.md §5. Rates are null when the denominator is 0.
{ from, to, totals: Quality, byPlatform:[{ platform } & Quality], series:[{ day } & Quality] }
```

### Users

```ts
// list row
{ id, username, displayName|null, email, avatarUrl|null, role, status, isVerified, emailVerified,
  followersCount, videosCount, lastActiveAt|null, createdAt }
// detail = row +
{ statusReason|null, suspendedUntil|null, isPrivate, verifiedAt|null, deletionScheduledAt|null,
  profile:{ bio, location, website, professionalTitle },
  counts:{ followers, following, videos, comments, likesReceived, reportsFiled, reportsAgainst, openReports },
  recentActions: ModerationAction[], openReports: Report[], verification: VerificationRequest|null }
// activity item
{ id, type, action, summary|null, entityType|null, entityId|null, metadata:{}, createdAt }
```

Action bodies (exactly as the contract): `suspend { reason, until? }`, `ban { reason }`,
`restore { reason? }`, `PATCH role { role }`; `verify` / `revoke-verification` take no body.

### Content

```ts
// video (list row and detail share the shape; detail must carry signed playback URLs)
{ id, author:UserMini, caption, description|null, hashtags:string[], category:{id,slug,name}|null,
  visibility, allowComments, sound:{title,artist,isOriginal}|null,
  playback:{ hlsUrl|null, mp4Url|null, thumbnailUrl|null, durationMs|null, width, height, aspectRatio },
  stats:{ views, likes, comments, shares, saves }, isPublished, publishedAt|null, createdAt,
  updatedAt|null, deletedAt|null, processingStatus, processingError|null, moderationStatus,
  moderationReason|null, sizeBytes|null, mimeType|null, publishRequested,
  renditions:[{ name, width, height, bitrateKbps, sizeBytes }] }
// comment
{ id, videoId, videoCaption|null, author:UserMini, parentId|null, body, likesCount, repliesCount,
  moderationStatus, deletedAt|null, createdAt }
// category  (create/update body: slug, name, description?, iconKey?, sortOrder?, isActive?, translations?)
{ id, slug, name, description|null, iconKey|null, sortOrder, isActive,
  translations:{ [locale]: { name, description } }, videosCount, createdAt, updatedAt|null }
// hashtag  (PATCH body { isBlocked })
{ id, tag, videosCount, isBlocked, createdAt }
```

`POST /admin/videos/:id/remove` takes `{ reason }`; `restore` and `reprocess` take no body.

### Moderation

```ts
// case row
{ id, targetType, targetId, targetUser:UserMini|null, status, priority, reportsCount, flagsCount,
  assignee:UserMini|null, resolution|null, resolvedAt|null, createdAt, updatedAt|null,
  preview:CaseTarget|null }
// case detail = row +
{ resolutionNote|null, resolvedBy|null, target:CaseTarget|null, reports:Report[],
  flags:AutoFlag[], notes:Note[], actions:ModerationAction[] }
CaseTarget = { type, id, exists, status|null, title|null, excerpt|null, thumbnailUrl|null, author:UserMini|null }
Report     = { id, caseId|null, reporter:UserMini, targetType|null, targetId|null, reason, details|null, createdAt }
AutoFlag   = { id, source: 'RULE'|'PROVIDER'|'USER_REPORT', rule:{id,name}|null, provider|null,
               labels:[{label,score|null}], excerpt|null, createdAt }
Note       = { id, author:UserMini, body, createdAt }
ModerationAction = { id, caseId|null, moderator:UserMini, action, targetType|null, targetId|null,
                     targetUser:UserMini|null, reason|null, metadata:{}, createdAt }
// rule (create/update body: name, type, pattern, appliesTo[], action, severity 1..10, isActive)
{ id, name, type, pattern, appliesTo:string[], action, severity, isActive, createdBy:UserMini|null,
  createdAt, updatedAt|null }
// appeal
{ id, user:UserMini, action:ModerationAction, message, status:'PENDING'|'UPHELD'|'OVERTURNED',
  reviewer:UserMini|null, reviewNote|null, createdAt, resolvedAt|null }
```

Bodies: `POST …/cases/:id/assign` is sent with an **empty object** (the API assigns the case to the caller;
the dashboard never assigns to anyone else); `/notes { body }`;
`/resolve { resolution, note, remove?, suspendUntil? }`;
`POST …/appeals/:id/resolve { status: 'UPHELD'|'OVERTURNED', note }`.
`flags` are automated suggestions: the dashboard labels them _"automated suggestion – human review
required"_ and never acts on them automatically.

### Verification

```ts
{ id, user:UserMini, status:'PENDING'|'APPROVED'|'REJECTED'|'REVOKED', category|null,
  submittedInfo:{ fullName|null, statement|null, links:string[], documents:[{ url, name|null, mimeType|null }] },
  reviewer:UserMini|null, reviewNote|null, createdAt, reviewedAt|null }
```

`documents[].url` and `links[]` must be absolute (signed) `http(s)` URLs; the dashboard refuses to link any
other scheme. There is **no** `GET /admin/verification-requests/:id`: review happens from the queue, so list
items carry everything a reviewer needs. `approve { note? }`, `reject { note }` (note required).

### Audit & settings

```ts
// audit log
{ id, actor:UserMini|null, actorRole|null, action, entityType|null, entityId|null, metadata:{},
  ipAddress|null, userAgent|null, createdAt }
// GET /admin/settings → array | { items } | { settings } of
{ key, value, updatedAt|null, updatedBy:UserMini|null }
// PUT /admin/settings/:key  body { value }
```

Keys and value types the dashboard edits (SUPER_ADMIN write, ADMIN read): `stories.enabled`,
`verification.enabled`, `registration.open` (boolean); `upload.maxVideoSeconds` (integer 1..36000),
`upload.maxVideoMb` (integer 1..10240 in the form; the API accepts at most 10000, higher values → `VALIDATION_FAILED`); `app.minVersion` (`x.y.z`). Other keys returned by the API are listed
read-only.

## 4. Behaviour the dashboard assumes (enforced server-side, mirrored as UI hints)

| Rule                                                                                                 | Where                                   |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `MODERATOR` may suspend only **with `until`**; indefinite suspension and `ban` are `ADMIN`+          | `POST /admin/users/:id/suspend`, `/ban` |
| `verify` / `revoke-verification` need `verification:review` (ADMIN+)                                 | contract §3.13 / §7                     |
| Hashtag block/unblock needs `categories:manage` (ADMIN+); listing needs `content:read`               | `PATCH /admin/hashtags/:id`             |
| Role changes are SUPER_ADMIN only; the last SUPER_ADMIN cannot be demoted                            | `PATCH /admin/users/:id/role`           |
| Appeals go to a different moderator than the original actor when possible                            | appeals resolve                         |
| Every mutation writes an `AuditLog` row                                                              | all                                     |
| Signed playback/document URLs expire; the dashboard re-fetches on every render and never caches them | video detail, verification              |
