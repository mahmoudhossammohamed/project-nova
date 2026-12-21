# PROJECT_NOVA – API Contract (v1)

This is the **binding contract** between `services/api`, `services/video-worker`, `apps/mobile` and
`apps/admin`. The running API publishes the authoritative OpenAPI document at `/api/docs-json`
(snapshot committed at `packages/shared-contracts/openapi.json`). If implementation and this file
diverge, fix whichever is wrong **and** keep both in sync.

Names of enums, columns and relations come from `services/api/prisma/schema.prisma`.
Shared constants/types: `packages/shared-contracts` (`@nova/shared-contracts`).

## 1. Conventions

| Topic                             | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base URL                          | `{API_PUBLIC_URL}/api/v1`; Swagger UI `/api/docs`, JSON `/api/docs-json`; health `/health/live`, `/health/ready` (unversioned)                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Format                            | JSON, `camelCase`, ISO-8601 UTC timestamps, UUID ids, integers for counts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Auth                              | `Authorization: Bearer <accessJwt>` (TTL 15m). Refresh token: opaque 256-bit, 30d, **rotated on every use**, reuse ⇒ whole family revoked                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Public routes                     | marked `public`; `optional` = works anonymously but personalises when a valid token is sent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Errors                            | `{ statusCode, code, message, details?, requestId, timestamp, path }` (see `ErrorCode` in shared-contracts). `details` for validation = `[{ field, message }]`                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Cursor pagination (app endpoints) | `?limit=20&cursor=<opaque>` (limit 1..50) → `{ items: T[], nextCursor: string \| null }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Page pagination (admin tables)    | `?page=1&pageSize=20&q=&sort=&order=asc\|desc` (pageSize ≤ 100) → `{ items, page, pageSize, total, totalPages }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Idempotency                       | Like/save/follow/block are idempotent (repeat = same end state, 200). Messages carry `clientMessageId` (unique per sender).                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Localisation                      | `Accept-Language` (`en`, `ar`) selects category/translated names and error `message` where available                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Rate limits                       | Global default + stricter on `/auth/*`; `429` with `Retry-After`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Media URLs                        | View models contain **absolute URLs**. Public media → `CDN_BASE_URL`/API media route. Private media (chat, non-public video, verification docs) → short-lived signed URLs minted per response.                                                                                                                                                                                                                                                                                                                                                                                      |
| Restricted accounts               | `SUSPENDED`/`BANNED` users can still authenticate but only reach routes decorated `@AllowRestricted` (`GET /me`, `/auth/logout*`, `/auth/sessions*`, `/me/moderation`, `/me/appeals*`, `/me/delete*`). Everything else → `403 ACCOUNT_SUSPENDED` / `ACCOUNT_BANNED` (`ACCOUNT_PENDING_DELETION` for accounts in the deletion grace period) with `details` (`suspendedUntil`, `reason`, `deletionScheduledAt`). A suspension is lifted automatically once `suspendedUntil` has passed. Status and role are read from the database on every request (≤ 10 s cache), not from the JWT. |
| Health                            | `GET /health/live` → `200 { status: "ok" }`; `GET /health/ready` (PostgreSQL + Redis) → `200 { status: "ok", details }`, or `503` using the standard error envelope with `code: "SERVICE_UNAVAILABLE"` (`ErrorCode.SERVICE_UNAVAILABLE`, also used by `POST /events`) and `details` = the failing indicators.                                                                                                                                                                                                                                                                       |
| Soft-removed content              | `moderationStatus=REMOVED` or `deletedAt` set ⇒ `404` for everyone except owner (owner sees a removal notice via `/me/moderation`) and admins.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Blocks                            | A block in either direction hides profiles/videos/comments/stories from each other, forbids follow/message, and removes follows between the two users.                                                                                                                                                                                                                                                                                                                                                                                                                              |

### Password / identity rules

- Email: lowercase + trimmed, RFC-valid, ≤ 254 chars. Username: `^[a-z0-9._]{3,30}$`, no leading/trailing `.`/`_`, no `..`, reserved names rejected.
- Password: 8–128 chars with at least one letter and one digit. Argon2id hashing.

### Rankings & counters

Counters (`likesCount`, …) are updated atomically in the same transaction as the interaction row.
Duplicate interactions are prevented by composite primary keys (catch `P2002` ⇒ treat as already done).

## 2. View models

```
AuthTokens      { accessToken, refreshToken, expiresIn: seconds, tokenType: "Bearer" }
AuthResponse    { user: MeView, tokens: AuthTokens }
UserSummary     { id, username, displayName, avatarUrl|null, isVerified, isPrivate,
                  viewer?: { isFollowing, isFollowedBy, isFollowRequested, isBlocked, isMutual } }
MeView          { id, email, username, role, status, emailVerified, isPrivate, isVerified,
                  profile: ProfileFields, settings: SettingsView, deletionScheduledAt|null,
                  counts: { followers, following, videos, likesReceived }, createdAt }
ProfileFields   { displayName, bio|null, avatarUrl|null, coverUrl|null, location|null, website|null,
                  professionalTitle|null, socialLinks: [{platform,url}], skills: string[], interests: string[] }
ProfileView     UserSummary & ProfileFields & { followersCount, followingCount, videosCount, likesReceived,
                  createdAt, canViewContent: boolean, mutualFollowersCount, mutualFollowersPreview: UserSummary[] }
SettingsView    { language, theme, whoCanMessage, showActivityStatus, allowDownloads, showLikedVideos,
                  discoverableByEmail, notificationPrefs, dataSaver, autoplayOnCellular, analyticsOptIn }
CategoryView    { id, slug, name, description|null, iconUrl|null }
HashtagView     { tag, videosCount }
VideoView       { id, author: UserSummary, caption, description|null, hashtags: string[], category: CategoryView|null,
                  visibility, allowComments, sound: { title|null, artist|null, isOriginal },
                  playback: { hlsUrl|null, mp4Url|null, thumbnailUrl|null, durationMs|null, width|null, height|null, aspectRatio|null },
                  stats: { views, likes, comments, shares, saves },
                  viewer: { liked, saved, isFollowingAuthor, isOwner },
                  isPublished, publishedAt|null, createdAt,
                  // owner/admin only:
                  processingStatus?, processingError?, moderationStatus? }
CommentView     { id, videoId, author: UserSummary, parentId|null, replyTo: UserSummary|null, body, likesCount,
                  repliesCount, createdAt, isRemoved, viewer: { liked, canDelete } }
ProjectView     { id, owner: UserSummary, name, description|null, skills, externalUrl|null, completedAt|null,
                  visibility, isFeatured, images: [{id,url,caption|null}], videos: VideoView[], likesCount,
                  viewer: { liked, isOwner }, createdAt }
PortfolioLink   { id, title, url, kind|null }
StoryView       { id, author: UserSummary, mediaType, mediaUrl, thumbnailUrl|null, durationMs|null, caption|null,
                  visibility, viewsCount (owner only), expiresAt, createdAt, viewer: { seen } }
StoryGroup      { user: UserSummary, hasUnseen, stories: StoryView[] }
ConversationView{ id, participant: UserSummary & { isOnline, lastSeenAt|null }, lastMessage: MessageView|null,
                  unreadCount, updatedAt }
MessageView     { id, conversationId, senderId, clientMessageId|null, type, body|null,
                  media: { url, thumbnailUrl|null, mimeType, width|null, height|null, durationMs|null }|null,
                  sharedVideo: VideoView|null, sharedProject: ProjectView|null, sharedUser: UserSummary|null,
                  replyTo: { id, senderId, type, bodyPreview }|null,
                  status: "SENT"|"DELIVERED"|"READ", createdAt, deliveredAt|null, readAt|null, isDeleted }
NotificationView{ id, type, actor: UserSummary|null, entityType|null, entityId|null, data, isRead, createdAt }
UploadTarget    { uploadId, key, method: "PUT", url, headers: Record<string,string>, expiresAt }
ShareMetadata   { type: "user"|"video"|"project", url, deepLink, title, description, imageUrl|null }
```

## 3. REST endpoints

`Auth` column: `public`, `optional`, `user` (any authenticated active user), `mod` (MODERATOR+),
`admin` (ADMIN+), `super` (SUPER_ADMIN), `internal` (worker secret).

### 3.1 Auth (`/auth`) – module `auth`

| Method & path                            | Auth   | Body → Result                                                                                                                                                                |
| ---------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/register`                    | public | `{ email, password, username, displayName? }` → `201 AuthResponse` (sends verification email; creates Profile+Settings)                                                      |
| `POST /auth/login`                       | public | `{ email \| username (as `identifier`), password, deviceName? }` → `AuthResponse`. A `PENDING_DELETION` account that logs in has its deletion cancelled (email notice sent). |
| `POST /auth/refresh`                     | public | `{ refreshToken }` → `AuthTokens` (rotation; reuse detection)                                                                                                                |
| `POST /auth/logout`                      | user*  | `{ refreshToken? }` → `204` (without a body the caller's current session is revoked)                                                                                         |
| `POST /auth/logout-all`                  | user*  | → `204` (revokes every session)                                                                                                                                              |
| `POST /auth/forgot-password`             | public | `{ email }` → `202` always (no enumeration)                                                                                                                                  |
| `POST /auth/reset-password`              | public | `{ token, newPassword }` → `204`; revokes all sessions                                                                                                                       |
| `POST /auth/verify-email`                | public | `{ token }` → `204`                                                                                                                                                          |
| `POST /auth/resend-verification`         | user   | → `202`                                                                                                                                                                      |
| `POST /auth/change-password`             | user   | `{ currentPassword, newPassword }` → `204` (revokes other sessions)                                                                                                          |
| `GET /auth/sessions`                     | user   | → `[{ id, deviceName, ipAddress, createdAt, lastUsedAt, isCurrent }]`                                                                                                        |
| `DELETE /auth/sessions/:id`              | user   | → `204`                                                                                                                                                                      |
| `GET /auth/username-available?username=` | public | → `{ available, reason? }`                                                                                                                                                   |

Behaviour notes (implemented in `services/api`):

- `AuthResponse = { user: MeView, tokens: { accessToken, refreshToken, expiresIn: 900, tokenType: "Bearer" } }`; `AuthTokens` (refresh) is the bare `tokens` object. `login` accepts `identifier` (or the aliases `email` / `username`).
- Errors: wrong credentials `401 INVALID_CREDENTIALS` (identical for unknown accounts); wrong _current_ password on change-password / email change / account deletion `403 INVALID_CREDENTIALS`; policy violation `400 WEAK_PASSWORD`; duplicate `409 EMAIL_TAKEN` / `USERNAME_TAKEN`; expired/used/unknown email or reset tokens `400 TOKEN_EXPIRED` / `TOKEN_INVALID`; unknown, revoked or expired refresh token `401 TOKEN_INVALID` / `TOKEN_EXPIRED`; rotated refresh token presented again `401 REFRESH_TOKEN_REUSED` (whole session revoked – there is no grace window); registration closed (`REGISTRATION_OPEN` / `registration.open` = false) `403 FORBIDDEN`.
- Repeated failed logins per identifier (`LOGIN_MAX_FAILED_ATTEMPTS` per `LOGIN_FAILURE_WINDOW_SECONDS`) → `429 RATE_LIMITED` + `Retry-After`.
- `DELETE /auth/sessions/:id` is idempotent for the caller's own sessions and `404` for unknown/foreign ids. `GET/DELETE /auth/sessions*` are `@AllowRestricted`.
- E-mail links use `{APP_PUBLIC_URL}/verify-email?token=…`, `/reset-password?token=…`, `/confirm-email-change?token=…` (and the `{APP_DEEP_LINK_SCHEME}://` equivalents); the web app must serve these pages and call the matching endpoints.

### 3.2 Me / account / settings – module `users`

| Method & path                                    | Auth   | Notes                                                                                                                                                                                   |
| ------------------------------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /me`                                        | user*  | `MeView`                                                                                                                                                                                |
| `PATCH /me/profile`                              | user   | any of `displayName, bio, location, website, professionalTitle, socialLinks[], skills[], interests[]` (limits: bio 300, skills ≤ 30, interests ≤ 30, socialLinks ≤ 10, https URLs only) |
| `PATCH /me/username`                             | user   | `{ username }` (rate-limited; 409 `USERNAME_TAKEN`)                                                                                                                                     |
| `PUT /me/avatar` / `PUT /me/cover`               | user   | `{ uploadId }` (purpose AVATAR / PROFILE_COVER, must be UPLOADED + owned) · `DELETE` same paths                                                                                         |
| `PATCH /me/privacy`                              | user   | `{ isPrivate }` – switching to public auto-accepts pending requests                                                                                                                     |
| `GET /me/settings` · `PATCH /me/settings`        | user   | `SettingsView` (partial update)                                                                                                                                                         |
| `POST /me/email/change`                          | user   | `{ newEmail, password }` → `202` (verification mail to new address); `409 EMAIL_TAKEN`, `403 INVALID_CREDENTIALS`                                                                       |
| `POST /me/email/confirm`                         | public | `{ token }` → `204` (applies the pending change; token from the mail link, so no session is required; `409 EMAIL_TAKEN` if the address was taken meanwhile)                             |
| `POST /me/devices` · `DELETE /me/devices/:token` | user   | `{ token, platform }` FCM registration → `204` (idempotent upsert / removal)                                                                                                            |
| `GET /me/saved`                                  | user   | cursor → `VideoView[]` (private)                                                                                                                                                        |
| `GET /me/liked`                                  | user   | cursor → `VideoView[]`                                                                                                                                                                  |
| `GET /me/drafts`                                 | user   | cursor → `VideoView[]` (videos with `publishedAt = null`, not removed)                                                                                                                  |
| `GET /me/blocks`                                 | user   | cursor → `UserSummary[]`                                                                                                                                                                |
| `GET /me/follow-requests`                        | user   | cursor → `[{ id, requester: UserSummary, createdAt }]` (incoming, PENDING)                                                                                                              |
| `GET /me/data-export`                            | user   | bounded JSON export of the caller's own data                                                                                                                                            |
| `POST /me/delete`                                | user*  | `{ password }` → `202 { deletionScheduledAt }` (grace period `ACCOUNT_DELETION_GRACE_DAYS`, default 14; sessions revoked; profile hidden)                                               |
| `POST /me/delete/cancel`                         | user*  | → `204`                                                                                                                                                                                 |

### 3.3 Users, profiles, follow graph, blocks – modules `profiles`, `social`

| Method & path                                                                   | Auth         | Notes                                                                                                                                                                                |
| ------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /users/:idOrUsername`                                                      | optional     | `ProfileView` (private accounts expose header info only; `canViewContent=false` for non-followers)                                                                                   |
| `GET /users/:id/videos`                                                         | optional     | cursor → `VideoView[]` (only PUBLIC+published+ACTIVE; FOLLOWERS if following; owner sees all non-removed) ; `403 PRIVATE_ACCOUNT` if not allowed                                     |
| `GET /users/:id/projects` · `GET /users/:id/portfolio`                          | optional     | cursor `ProjectView[]` · `{ links: PortfolioLink[], featuredProjects: ProjectView[] }`                                                                                               |
| `GET /users/:id/followers` · `GET /users/:id/following`                         | optional     | cursor → `UserSummary[]` (private accounts: followers/self only)                                                                                                                     |
| `GET /users/:id/mutual-followers`                                               | user         | cursor → `UserSummary[]` (people I follow who follow :id)                                                                                                                            |
| `POST /users/:id/follow`                                                        | user         | → `{ status: "FOLLOWING" \| "REQUESTED" }` (private target ⇒ creates FollowRequest + FOLLOW_REQUEST notification)                                                                    |
| `DELETE /users/:id/follow`                                                      | user         | unfollow or cancel pending request → `204`                                                                                                                                           |
| `DELETE /users/:id/followers`                                                   | user         | remove the follower `:id` from my followers → `204` (idempotent)                                                                                                                     |
| `POST /follow-requests/:id/accept` · `/reject`                                  | user         | target user only → `204`                                                                                                                                                             |
| `POST /users/:id/block` · `DELETE /users/:id/block`                             | user         | `204`                                                                                                                                                                                |
| `POST /users/:id/report`                                                        | user         | `{ reason, details? }` → `201 { id }`                                                                                                                                                |
| `GET /me/portfolio-links` · `POST` · `PATCH /me/portfolio-links/:id` · `DELETE` | user         | `{ title, url, kind?, sortOrder? }` Implementation notes: `GET` returns a plain array (max 20 links, `title` ≤ 80, http(s) `url`); `PortfolioLink` additionally carries `sortOrder`. |
| `POST /me/projects`                                                             | user         | `{ name, description?, skills?, externalUrl?, completedAt?, visibility?, isFeatured?, imageUploadIds?, videoIds? }` → `ProjectView`                                                  |
| `GET /projects/:id`                                                             | optional     | `ProjectView`                                                                                                                                                                        |
| `PATCH /projects/:id` · `DELETE /projects/:id`                                  | user (owner) | partial update (incl. `imageUploadIds` full replace, `videoIds` full replace – videos must be the owner's)                                                                           |
| `POST /projects/:id/like` · `DELETE …/like`                                     | user         | `{ liked, likesCount }`                                                                                                                                                              |
| `POST /projects/:id/report`                                                     | user         | as user report                                                                                                                                                                       |

### 3.4 Uploads – module `media`

| Method & path                         | Auth          | Notes                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /uploads`                       | user          | `{ purpose, mimeType, sizeBytes, fileName? }` → `UploadTarget`. Validates purpose-specific MIME allow-list and size limits (`UPLOAD_MAX_*`). Direct-to-storage `PUT` (signed URL); API never proxies large bodies in production.                                                                                                                                                            |
| `POST /uploads/:id/complete`          | user          | verifies object exists (HEAD), size ≤ declared + sniffs magic bytes → `{ id, status, key, sizeBytes }`                                                                                                                                                                                                                                                                                      |
| `DELETE /uploads/:id`                 | user          | abort/cleanup owned, not-yet-claimed asset → `204`                                                                                                                                                                                                                                                                                                                                          |
| `PUT /storage/local/*key?exp&max&sig` | signed        | **dev storage adapter only** (streaming write, size-capped to `max`, HMAC verified; the request `Content-Type` must equal the signed one). Verify with `verifyLocalRequest` from `@nova/storage`, write with `LocalStorageProvider.put({ …, maxBytes })`                                                                                                                                    |
| `GET /media/*key`                     | public/signed | dev/local media serving; private prefixes require `?exp&sig` (object token) or `?exp&sig&prefix=<prefix/>` (prefix token covering every object under the prefix, e.g. a whole HLS tree). Support `Range`; when serving an `.m3u8` for a prefix token pass it through `appendQueryToPlaylist` so relative segment URLs keep the token. Verify with `verifyLocalRequest` from `@nova/storage` |

### 3.5 Videos, feed, discovery – modules `videos`, `feed`, `categories`, `discover`

| Method & path                                                                                | Auth          | Notes                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /videos`                                                                               | user          | `{ fileName, mimeType, sizeBytes, caption?, description?, hashtags?, categoryId?, visibility?, allowComments?, soundTitle?, soundArtist?, trimStartMs?, trimEndMs?, coverTimeMs?, coverUploadId? , publish? }` → `201 { video: VideoView, upload: UploadTarget }` (draft, `PENDING_UPLOAD`) |
| `POST /videos/:id/upload-url`                                                                | user (owner)  | fresh `UploadTarget` (retry after expiry)                                                                                                                                                                                                                                                   |
| `POST /videos/:id/upload-complete`                                                           | user (owner)  | HEAD-verifies object, status→`UPLOADED`, enqueues `process-video` → `VideoView`                                                                                                                                                                                                             |
| `GET /videos/:id/status`                                                                     | user (owner)  | `{ processingStatus, progress: 0..100, error                                                                                                                                                                                                                                                | null }` |
| `GET /videos/:id`                                                                            | optional      | `VideoView` (visibility + blocks + moderation enforced)                                                                                                                                                                                                                                     |
| `PATCH /videos/:id`                                                                          | user (owner)  | `caption, description, hashtags, categoryId, visibility, allowComments, coverUploadId`                                                                                                                                                                                                      |
| `POST /videos/:id/publish` · `/unpublish`                                                    | user (owner)  | publish when `READY` else sets `publishRequested` (auto-publishes when processing finishes)                                                                                                                                                                                                 |
| `DELETE /videos/:id`                                                                         | user (owner)  | soft delete → `204`                                                                                                                                                                                                                                                                         |
| `POST /videos/:id/views`                                                                     | optional      | `{ watchedMs, completed }` → `204` (deduplicated per viewer/video/30 min; owner views not counted)                                                                                                                                                                                          |
| `POST /videos/:id/like` · `DELETE`                                                           | user          | `{ liked, likesCount }`                                                                                                                                                                                                                                                                     |
| `POST /videos/:id/save` · `DELETE`                                                           | user          | `{ saved, savesCount }`                                                                                                                                                                                                                                                                     |
| `POST /videos/:id/share`                                                                     | optional      | `{ channel }` → `{ sharesCount, shareUrl }`                                                                                                                                                                                                                                                 |
| `POST /videos/:id/not-interested` · `DELETE`                                                 | user          | `{ notInterested }`. Idempotent negative feedback: the video disappears from the viewer's feeds immediately (also from cached snapshots) and the author/category affinity is lowered; `400` on own video                                                                                    |
| `POST /videos/:id/report`                                                                    | user          | `{ reason, details? }`                                                                                                                                                                                                                                                                      |
| `GET /videos/:id/comments`                                                                   | optional      | cursor, `sort=top\|new` → `CommentView[]` (top-level)                                                                                                                                                                                                                                       |
| `POST /videos/:id/comments`                                                                  | user          | `{ body (≤ 500), parentId? }` → `CommentView` (replies attach to the top-level comment; `@mention` notifications)                                                                                                                                                                           |
| `GET /comments/:id/replies`                                                                  | optional      | cursor → `CommentView[]` (oldest first). A deleted/removed top-level comment that still has replies stays in the list as a tombstone (`isRemoved: true`, empty `body`); other removed comments are omitted                                                                                  |
| `DELETE /comments/:id`                                                                       | user          | author, video owner or mod → `204`                                                                                                                                                                                                                                                          |
| `POST /comments/:id/like` · `DELETE`                                                         | user          | `{ liked, likesCount }`                                                                                                                                                                                                                                                                     |
| `POST /comments/:id/report`                                                                  | user          |                                                                                                                                                                                                                                                                                             |
| `GET /feed/for-you`                                                                          | optional      | cursor → `VideoView[]` baseline ranking (docs/architecture/FEED_RANKING.md)                                                                                                                                                                                                                 |
| `GET /feed/following`                                                                        | user          | cursor → videos from followed creators, newest first                                                                                                                                                                                                                                        |
| `GET /feed/latest`                                                                           | optional      | cursor, `categoryId?`                                                                                                                                                                                                                                                                       |
| `GET /categories`                                                                            | public        | `CategoryView[]` (active, localised) · `GET /categories/:slug/videos` cursor                                                                                                                                                                                                                |
| `GET /hashtags/trending`                                                                     | public        | `HashtagView[]` · `GET /hashtags/:tag` → `HashtagView` · `GET /hashtags/:tag/videos` cursor                                                                                                                                                                                                 |
| `GET /discover/overview`                                                                     | optional      | `{ categories, trendingHashtags, popularCreators: UserSummary[], trendingVideos: VideoView[] }`                                                                                                                                                                                             |
| `GET /discover/trending-videos` · `/discover/popular-creators` · `/discover/suggested-users` | optional/user | cursor                                                                                                                                                                                                                                                                                      |

### 3.6 Search – module `search`

| Method & path                                                                                                                                                  | Auth     | Notes                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /search?q&type=all\|users\|videos\|hashtags\|categories\|projects&sort=relevance\|recent\|popular&categoryId&skill&verifiedOnly&limit&cursor&record=true` | optional | `type=all` → `{ users, videos, hashtags, categories, projects }` (top N, no cursor); specific type → `{ items, nextCursor }`. Authenticated, non-paginated queries are recorded in history/trending. |
| `GET /search/suggestions?q=`                                                                                                                                   | optional | autocomplete `{ queries: string[], users: UserSummary[], hashtags: HashtagView[] }`                                                                                                                  |
| `GET /search/history` · `DELETE /search/history` · `DELETE /search/history/:id`                                                                                | user     | recent queries `[{ id, query, updatedAt }]`                                                                                                                                                          |
| `GET /search/trending`                                                                                                                                         | public   | `{ queries: [{ query, count }], hashtags: HashtagView[] }`                                                                                                                                           |

### 3.7 Messaging (REST part) – module `messaging`

| Method & path                                          | Auth               | Notes                                                                                                                                        |
| ------------------------------------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /conversations?q&cursor`                          | user               | `ConversationView[]` (hidden conversations excluded; `q` matches participant name/username **and** message text inside my own conversations) |
| `POST /conversations`                                  | user               | `{ userId }` → get-or-create `ConversationView` (blocks / `whoCanMessage` enforced → `403 MESSAGING_NOT_ALLOWED`)                            |
| `GET /conversations/:id` · `DELETE /conversations/:id` | user (participant) | delete = hide + clear history for me only                                                                                                    |
| `GET /conversations/:id/messages?cursor&limit`         | user (participant) | newest-first `MessageView[]`, honours `clearedAt` and per-user deletions                                                                     |
| `POST /conversations/:id/messages`                     | user (participant) | REST fallback for `message:send`                                                                                                             |
| `POST /conversations/:id/read`                         | user (participant) | `{ upToMessageId? }` → `{ unreadCount: 0 }` (emits read receipts)                                                                            |
| `GET /conversations/unread-count`                      | user               | `{ count }` (total unread messages)                                                                                                          |
| `DELETE /messages/:id?scope=me\|everyone`              | user               | `everyone` = sender only within 48 h → tombstone                                                                                             |

Message `type`: `TEXT` (body ≤ 2000), `IMAGE`/`VIDEO` (`uploadId` with purpose CHAT_IMAGE/CHAT_VIDEO, private media), `SHARED_VIDEO` (`sharedVideoId`), `SHARED_PROJECT`, `SHARED_PROFILE` (`sharedUserId`). Shared entities are re-authorised **for the reader** at read time (a recipient who cannot see a private video sees a placeholder).

### 3.8 Notifications – module `notifications`

| Method & path                                                   | Auth | Notes                                                                                                     |
| --------------------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------- |
| `GET /notifications?cursor&unreadOnly&type`                     | user | `NotificationView[]`                                                                                      |
| `GET /notifications/unread-count`                               | user | `{ count }`                                                                                               |
| `POST /notifications/:id/read` · `POST /notifications/read-all` | user | `204`                                                                                                     |
| `DELETE /notifications/:id`                                     | user | `204`                                                                                                     |
| `GET /me/notification-preferences` · `PATCH`                    | user | `{ likes, comments, followers, mentions, messages, projects, system }` each `{ inApp: bool, push: bool }` |

`NotificationType` → preference group: likes (`VIDEO_LIKE`,`COMMENT_LIKE`), comments (`COMMENT`,`COMMENT_REPLY`), followers (`NEW_FOLLOWER`,`FOLLOW_REQUEST`,`FOLLOW_REQUEST_ACCEPTED`), mentions (`MENTION`), messages (`MESSAGE`), projects (`PROJECT_LIKE`), system (`MODERATION`,`VERIFICATION`,`SYSTEM`); `VIDEO_PUBLISHED` belongs to the followers group (sent to followers when a video is published, batched, only if `NOTIFY_FOLLOWERS_ON_PUBLISH`, default `true`; blocked users and users who disabled the group are skipped). `MODERATION` / `VERIFICATION` are delivered even to restricted (suspended/banned) users.

### 3.9 Stories (feature flag `stories.enabled`; when off every route returns `404 FEATURE_DISABLED`)

| Method & path                                      | Auth         | Notes                                                                        |
| -------------------------------------------------- | ------------ | ---------------------------------------------------------------------------- |
| `GET /stories/feed`                                | user         | `StoryGroup[]` (me + followed users, non-expired, unseen first)              |
| `POST /stories`                                    | user         | `{ uploadId, mediaType, caption?, visibility? }` → `StoryView` (24 h expiry) |
| `GET /users/:id/stories`                           | user         | `StoryView[]` visible to me                                                  |
| `POST /stories/:id/view`                           | user         | `204` (idempotent)                                                           |
| `GET /stories/:id/viewers`                         | user (owner) | cursor → `[{ user: UserSummary, viewedAt }]`                                 |
| `DELETE /stories/:id` · `POST /stories/:id/report` | user         |                                                                              |

### 3.10 Sharing / deep links – module `share`

| Method & path                                                                  | Auth   | Notes                                                                                            |
| ------------------------------------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------ |
| `GET /share/user/:username` · `/share/video/:id` · `/share/project/:id`        | public | `ShareMetadata` (only for publicly visible content; private ⇒ generic metadata)                  |
| `GET /u/:username` · `/v/:id` · `/p/:id` (**unversioned**, HTML)               | public | OpenGraph/Twitter-card landing page with "open in app" deep-link + store fallback                |
| `GET /.well-known/assetlinks.json` · `/.well-known/apple-app-site-association` | public | generated from `ANDROID_APP_ID`/`ANDROID_SHA256_CERT_FINGERPRINTS`/`IOS_TEAM_ID`/`IOS_BUNDLE_ID` |

Public URLs: `{APP_PUBLIC_URL}/u/<username>`, `/v/<videoId>`, `/p/<projectId>`; deep links:
`{APP_DEEP_LINK_SCHEME}://u/<username>`, `://v/<id>`, `://p/<id>`.

### 3.11 Moderation, appeals, verification (user-facing)

| Method & path                                    | Auth   | Notes                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /me/moderation`                             | user*  | actions taken against me / my content (`[{ id, action, reason, targetType, targetId, createdAt, appealable, appeal }]`)                                                                                                                                                                                                 |
| `POST /me/appeals` · `GET /me/appeals`           | user*  | `{ actionId, message }`                                                                                                                                                                                                                                                                                                 |
| `GET /me/verification` · `POST /me/verification` | user   | `{ category?, fullName, statement, links[], documentUploadIds[] }` (404 `FEATURE_DISABLED` unless `verification.enabled`)                                                                                                                                                                                               |
| `GET /config`                                    | public | public runtime config: `{ appName, features: { stories, verification, registration }, limits: { maxVideoSeconds, maxVideoMb, maxImageMb }, minAppVersion, links: { privacyPolicyUrl\|null, termsOfServiceUrl\|null }, accountDeletionGraceDays }` (values come from `AppSetting` rows with env defaults; cached ≤ 60 s) |

### 3.12 Creator analytics – module `analytics`

| Method & path                                               | Auth         | Notes                                                                                                                                                         |
| ----------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /analytics/me/overview?range=7d\|28d\|90d`             | user         | `{ totals: { views, likes, comments, shares, saves, followersGained, engagementRate }, series: [{ date, views, likes, comments, shares, followersGained }] }` |
| `GET /analytics/me/videos?cursor&sort=views\|likes\|recent` | user         | per-video stats                                                                                                                                               |
| `GET /analytics/videos/:id?range=`                          | user (owner) | per-video time series                                                                                                                                         |

### 3.12a Behavioural events – module `events` (docs/architecture/EVENTS.md)

| Method & path  | Auth     | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /events` | optional | `{ platform: ios\|android\|web, appVersion?, events: ClientEvent[1..50] }` → `202 { accepted, rejected }`. `ClientEvent = { eventId (uuid), type, schemaVersion, occurredAt (ISO with offset), sessionId, videoId?, properties? }`. Only client-observable types are accepted (`ANALYTICS_EVENT_CATALOG`); engagement events (likes, follows, …) are emitted by the server and rejected here. The user id comes from the token; properties are allow-listed per type. Idempotent by `eventId`; `503 SERVICE_UNAVAILABLE` + `Retry-After` only when the queue and the database are both down (clients retry the same batch). |

### 3.13 Administration (`/admin/*`) – module `admin`

All admin routes require a role in `MODERATOR+` and a **permission** (see `Permission` in shared-contracts);
every mutating call writes an `AuditLog` row. Page-based pagination.

| Method & path                                                                                   | Permission                           | Notes                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/dashboard/overview`                                                                 | `analytics:read`                     | real counts: `totalUsers, activeUsers{d1,d7,d30}, newUsers{today,d7,d30}, totalVideos, readyVideos, totalViews, totalLikes, totalComments, openReports, openCases, pendingReview, processingFailures, storageBytes` |
| `GET /admin/analytics/growth?from&to&interval=day\|week`                                        | `analytics:read`                     | `[{ date, newUsers, newVideos, activeUsers, views }]`                                                                                                                                                               |
| `GET /admin/analytics/content` · `/retention` · `/moderation` · `/storage` · `/processing`      | `analytics:read`                     | top videos/categories · D1/D7/D30 cohorts · case/report stats · storage by purpose · processing counts/durations/failures, plus 30-day queue-wait/processing p50/p95 and failure/rejection rates                    |
| `GET /admin/analytics/playback?from&to`                                                         | `analytics:read`                     | client playback quality from `analytics_events`: impressions, start/completion/skip/failure rates, startup p50/p95 — totals, by platform and per day (definitions in `architecture/EVENTS.md` §5)                   |
| `GET /admin/users`                                                                              | `users:read`                         | `q, status, role, verified, sort`                                                                                                                                                                                   |
| `GET /admin/users/:id` · `/activity`                                                            | `users:read`                         | detail + counts, recent actions, open reports; activity = audit/content timeline                                                                                                                                    |
| `POST /admin/users/:id/suspend` `{reason, until?}` · `/ban` `{reason}` · `/restore` `{reason?}` | `users:suspend` / `users:ban`        | revokes sessions; writes `ModerationAction` + audit + user notification                                                                                                                                             |
| `PATCH /admin/users/:id/role` `{role}`                                                          | `users:role`                         | SUPER_ADMIN only; cannot demote the last SUPER_ADMIN                                                                                                                                                                |
| `POST /admin/users/:id/verify` · `/revoke-verification`                                         | `verification:review`                |                                                                                                                                                                                                                     |
| `GET /admin/videos` · `GET /admin/videos/:id`                                                   | `content:read`                       | filters: `q, moderationStatus, processingStatus, categoryId, authorId`; detail includes signed playback URLs regardless of visibility                                                                               |
| `POST /admin/videos/:id/remove` `{reason}` · `/restore` · `/reprocess`                          | `content:remove`                     |                                                                                                                                                                                                                     |
| `GET /admin/comments` · `POST /admin/comments/:id/remove` · `/restore`                          | `content:read` / `content:remove`    |                                                                                                                                                                                                                     |
| `GET/POST /admin/categories` · `PATCH/DELETE /admin/categories/:id`                             | `categories:manage`                  | translations supported; delete = deactivate if videos exist                                                                                                                                                         |
| `GET /admin/hashtags` · `PATCH /admin/hashtags/:id` `{isBlocked}`                               | `content:read` / `categories:manage` |                                                                                                                                                                                                                     |
| `GET /admin/moderation/cases`                                                                   | `moderation:review`                  | `status, targetType, assigneeId, priority`                                                                                                                                                                          |
| `GET /admin/moderation/cases/:id`                                                               | `moderation:review`                  | reports, auto flags, notes, actions, target preview                                                                                                                                                                 |
| `POST /admin/moderation/cases/:id/assign` · `/notes` · `/resolve`                               | `moderation:review`                  | resolve `{ resolution, note, remove?: bool, suspendUntil? }`                                                                                                                                                        |
| `GET /admin/moderation/actions`                                                                 | `moderation:review`                  | immutable action history                                                                                                                                                                                            |
| `GET/POST/PATCH/DELETE /admin/moderation/rules`                                                 | `moderation:rules`                   | configurable rules                                                                                                                                                                                                  |
| `GET /admin/moderation/appeals` · `POST …/:id/resolve` `{status, note}`                         | `moderation:review`                  | appeals reviewed by a **different** moderator than the original actor when possible                                                                                                                                 |
| `GET /admin/verification-requests` · `POST …/:id/approve` · `/reject` `{note}`                  | `verification:review`                |                                                                                                                                                                                                                     |
| `GET /admin/audit-logs`                                                                         | `audit:read`                         | `actorId, action, entityType, from, to`                                                                                                                                                                             |
| `GET /admin/settings` · `PUT /admin/settings/:key`                                              | `settings:read` / `settings:write`   | feature flags and limits (`AppSetting`)                                                                                                                                                                             |

### 3.14 Internal (worker → API) – module `internal`

Header `X-Internal-Token: <INTERNAL_API_TOKEN>` (constant-time comparison). Implementation note: the endpoints are kept in the exported OpenAPI under the `Internal` tag (so the worker contract is machine-readable); they answer `200 { outcome: 'applied' | 'ignored' }`, and `410` for a deleted video.

| Method & path                                   | Body                                       |
| ----------------------------------------------- | ------------------------------------------ |
| `POST /internal/videos/:id/processing-progress` | `{ progress: 0..100, stage }`              |
| `POST /internal/videos/:id/processing-result`   | `VideoProcessingResult` (shared-contracts) |
| `POST /internal/stories/:id/processing-result`  | `StoryProcessingResult`                    |

### 3.15 Implementation notes and deviations (final)

- **JWT** access tokens carry `iss` and `aud=nova-clients` (algorithm pinned to HS256). Tokens issued before this change are rejected once; clients simply refresh.
- **Rate limits:** report endpoints (video, comment, user, project, story) use the `report` preset (`THROTTLE_REPORT_LIMIT`=30 per `THROTTLE_REPORT_TTL_SECONDS`=3600) instead of the default limiter.
- **Counters:** `Profile.videosCount` = published, non-deleted, non-`REMOVED` videos; `Hashtag.videosCount` = non-deleted, non-`REMOVED` videos. Moderation REMOVE/RESTORE adjusts both transactionally. DB `CHECK` constraints keep counters ≥ 0.
- **Uploads:** `upload.maxVideoMb` / `UPLOAD_MAX_VIDEO_MB` are capped at 10240 (the admin form uses the same cap).
- **Privacy:** switching an account to public auto-accepts pending follow requests (same locked logic as manual accept) and notifies each requester with `FOLLOW_REQUEST_ACCEPTED`.
- **Account state:** suspend, ban, role change, deletion request and purge revoke sessions, invalidate the account-state cache and disconnect the user's sockets.
- **Admin lists** take `page` / `pageSize` (not `limit`/`cursor`).
- **Stories:** the worker's processing callback is applied through `StoriesService.applyProcessingResult`.
- **Caching:** `GET /categories` is served from a 300 s Redis cache (invalidated on admin changes) and `GET /config` has `Cache-Control: public, max-age=60`.
- **OpenAPI:** `packages/shared-contracts/openapi.json` is generated; `npm run openapi:check -w @nova/api` fails when it is stale.

## 4. Realtime (Socket.IO) – module `messaging` gateway

- Endpoint: `{API_PUBLIC_URL}` namespace **`/realtime`**, default path `/socket.io`, transports `websocket` (+ polling fallback).
- Auth: access JWT in the handshake `auth: { token }` (never in the query string). Invalid/expired/restricted ⇒ connection refused with `connect_error` message `unauthorized`. The server re-checks user status on connect and on every authorised event.
- Server places the socket in room `user:<userId>`; conversation rooms are joined server-side only after membership is verified.
- Scaling: `@socket.io/redis-adapter`; presence stored in Redis with TTL heartbeat.

Client → server (all use acknowledgements `{ ok: true, ... } | { ok: false, code, message }`):
`message:send` (`SendMessagePayload`), `conversation:read` `{ conversationId, upToMessageId? }`,
`typing:start` / `typing:stop` `{ conversationId }`, `presence:watch` `{ userIds[] ≤ 100 }`.
Server → client: `message:new` (`MessageView`, emitted **with ack** ⇒ marks DELIVERED), `message:status`
`{ conversationId, messageIds, status: "DELIVERED"|"READ", at }`, `message:deleted`
`{ conversationId, messageId, scope }`, `conversation:updated` (`ConversationView`), `typing`
`{ conversationId, userId, isTyping }` (auto-expires after 6 s), `presence:update`
`{ userId, online, lastSeenAt }` (honours `showActivityStatus`), `notification:new` (`NotificationView`),
`notification:unread-count` `{ count }`, `unread:update` `{ total }`.

Offline recipients: persisted with `SENT`; on next connect the server delivers backlog (marking DELIVERED) and an FCM push is sent when
a device token exists and preferences allow.

## 5. Queues & worker contract

BullMQ on Redis (`REDIS_URL`). Names and payload types: `QUEUES` / `*JobData` in shared-contracts.

| Queue              | Job                                                                                                                                                                                | Producer → Consumer           |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `video-processing` | `process-video` `{ videoId, sourceKey, trimStartMs?, trimEndMs?, coverTimeMs?, customCoverKey? }`                                                                                  | API → `services/video-worker` |
| `story-processing` | `process-story` `{ storyId, sourceKey, mediaType }`                                                                                                                                | API → worker                  |
| `mail`             | `send-mail`                                                                                                                                                                        | API → API (mail processor)    |
| `push`             | `send-push`                                                                                                                                                                        | API → API (FCM)               |
| `analytics-events` | `ingest-analytics-events` `{ events: StoredAnalyticsEvent[] }` (batch insert, idempotent by `eventId`)                                                                             | API → API (events processor)  |
| `maintenance`      | repeatable: `delete-expired-accounts`, `expire-stories`, `recompute-trending`, `prune-search-events`, `prune-analytics-events`, `cleanup-orphan-uploads`, `close-stale-processing` | API scheduler → API           |

Storage layout (see `storageKeys` in shared-contracts): `videos/<id>/source.<ext>`, `videos/<id>/hls/master.m3u8`,
`videos/<id>/hls/<rendition>/index.m3u8`, `videos/<id>/mp4/<rendition>.mp4`, `videos/<id>/thumb.jpg`,
`avatars/<userId>/<uuid>.<ext>`, `chat/<conversationId>/<uuid>.<ext>` (private), `projects/<id>/<uuid>.<ext>`,
`stories/<id>/…`, `verification/<userId>/<uuid>.<ext>` (private).

The worker uses `@nova/storage` (providers: `local`, `s3`) to download the source, runs FFmpeg
(validate → probe → trim → thumbnail → renditions ladder (never upscales) → HLS + MP4 fallback), uploads
the outputs, then reports to the API through the internal callbacks. Failures are reported with a human
readable `error`; BullMQ retries transient errors (3 attempts, exponential back-off).

Worker semantics the API relies on (details: `services/video-worker/README.md`, `docs/architecture/VIDEO_PIPELINE.md`):

- **Timeline of `trimStartMs` / `trimEndMs` / `coverTimeMs`**: all three refer to the _source_ video and are clamped to
  it. A trim keeping ≥ 99.5 % of the source counts as "no trim"; a trimmed clip shorter than 0.5 s fails with
  `INVALID_TRIM`. The duration limit (`UPLOAD_MAX_VIDEO_SECONDS`, optionally lowered per job by `maxDurationSeconds`)
  applies to the _trimmed_ clip. Without `coverTimeMs` the thumbnail is taken 10 % into the clip; a usable
  `customCoverKey` always wins and is never deleted by the worker.
- **Failure semantics**: bad input (corrupt, not a video, too long, …) ⇒ `processing-result` with
  `status: FAILED` + a user-safe `error`, and the job _completes_ (no retries). Infrastructure problems
  (storage, network, FFmpeg crash, a missing source object) throw so BullMQ retries; only after the final attempt a
  `FAILED` result with a generic message is sent. A graceful worker shutdown re-queues the job without consuming an attempt.
- **Callbacks** are authenticated with `X-Internal-Token`, retried with back-off, and carry an `Idempotency-Key`
  header (`<job>:<jobId>:result`). `processing-result` must therefore be idempotent (same payload ⇒ same state); `409`
  is treated as "already applied", `404`/`410` as "entity deleted" (the worker then removes its outputs). Progress is
  best-effort, monotonic, 0–99 (the result carries completion).
- **Outputs** (re-)written by a job are deleted first, so reprocessing never leaves stale segments behind. Story outputs:
  `stories/<storyId>/media.<jpg|webp|mp4>` + `stories/<storyId>/thumb.jpg` (`processed.*` / `processed-thumb.jpg`
  if the source key itself would collide); image stories return `{ mediaKey, thumbnailKey }`, video stories also `durationMs`.
- **`QUEUE_PREFIX`** (default `bull`, BullMQ's default): producer and worker must use the same BullMQ `prefix`.

## 6. Environment variables (shared catalogue)

`APP_NAME` (default `PROJECT_NOVA`), `NODE_ENV`, `PORT` (3000), `LOG_LEVEL`, `API_PUBLIC_URL`, `APP_PUBLIC_URL`,
`APP_DEEP_LINK_SCHEME` (`nova`), `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET`, `JWT_ACCESS_TTL` (`15m`),
`REFRESH_TOKEN_TTL_DAYS` (30), `CORS_ORIGINS`, `NOTIFY_FOLLOWERS_ON_PUBLISH`, `THROTTLE_REPORT_LIMIT`, `THROTTLE_REPORT_TTL_SECONDS`, `INTERNAL_API_TOKEN`, `MEDIA_SIGNING_SECRET`,
`STORAGE_PROVIDER` (`local`|`s3`), `STORAGE_LOCAL_DIR`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`,
`S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`, `CDN_BASE_URL`, `MAIL_PROVIDER` (`console`|`smtp`), `MAIL_FROM`,
`SMTP_HOST/PORT/USER/PASSWORD/SECURE`, `FCM_SERVICE_ACCOUNT_JSON` / `FCM_SERVICE_ACCOUNT_PATH`,
`ACCOUNT_DELETION_GRACE_DAYS` (14), `UPLOAD_MAX_VIDEO_MB` (300), `UPLOAD_MAX_VIDEO_SECONDS` (180),
`UPLOAD_MAX_IMAGE_MB` (10), `THROTTLE_TTL_SECONDS`, `THROTTLE_LIMIT`, `ANDROID_APP_ID`, `ANDROID_SHA256_CERT_FINGERPRINTS`,
`IOS_TEAM_ID`, `IOS_BUNDLE_ID`, `PRIVACY_POLICY_URL`, `TERMS_OF_SERVICE_URL`.
API-only additions (all validated at boot, see `services/api/src/config/env.schema.ts`): `HOST`, `TRUST_PROXY`,
`SWAGGER_ENABLED`, `BODY_LIMIT`, `DATABASE_POOL_MAX`, `QUEUE_PREFIX`, `MEDIA_URL_TTL_SECONDS`, `ARGON2_MEMORY_KIB` /
`ARGON2_TIME_COST` / `ARGON2_PARALLELISM`, `LOGIN_MAX_FAILED_ATTEMPTS`, `LOGIN_FAILURE_WINDOW_SECONDS`,
`EMAIL_VERIFICATION_TTL_HOURS`, `PASSWORD_RESET_TTL_MINUTES`, `REGISTRATION_OPEN`, `THROTTLE_AUTH_TTL_SECONDS` /
`THROTTLE_AUTH_LIMIT`, `THROTTLE_SENSITIVE_TTL_SECONDS` / `THROTTLE_SENSITIVE_LIMIT`, `MAIL_OUTBOX_DIR`,
`MAINTENANCE_ENABLED`, `MAIL_QUEUE_ENABLED`, `PUSH_QUEUE_ENABLED`, `ANDROID_STORE_URL`, `IOS_STORE_URL`; seed only: `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`.
In production the API refuses to start with missing/placeholder/short (< 32 chars) `JWT_ACCESS_SECRET`,
`INTERNAL_API_TOKEN` or `MEDIA_SIGNING_SECRET`, a wildcard `CORS_ORIGINS`, or `MAIL_PROVIDER=console`.
Implementation notes B3 (messaging/search/share; details in `docs/api/WEBSOCKET.md`, `docs/architecture/SEARCH.md`,
`docs/architecture/NOTIFICATIONS.md`): no server-side conversation rooms (events go to each verified participant's
`user:<id>` room); `presence:watch` only returns users sharing a conversation with, or followed by, the caller; search
cursors are offsets into a bounded ranked window; trending/suggestions need ≥ 2 distinct users in 7 days; stories become
visible to others once `READY`; trigram indexes come from `prisma/sql/search_indexes.sql`.
Worker: `WORKER_CONCURRENCY`, `FFMPEG_PATH`, `FFPROBE_PATH`, `API_INTERNAL_URL`.
Admin (server-side only): `API_BASE_URL`, `ADMIN_SESSION_SECRET`.
Mobile (`--dart-define`): `API_BASE_URL`, `WS_URL`, `APP_NAME`, `PRIVACY_POLICY_URL`, `TERMS_OF_SERVICE_URL`.

## 7. Permission matrix

| Permission                                                                                                   | MODERATOR | ADMIN | SUPER_ADMIN |
| ------------------------------------------------------------------------------------------------------------ | :-------: | :---: | :---------: |
| `analytics:read`, `users:read`, `content:read`, `moderation:review`, `audit:read` (own actions only for MOD) |     ✔     |   ✔   |      ✔      |
| `content:remove`, `users:suspend` (temporary only for MOD)                                                   |     ✔     |   ✔   |      ✔      |
| `users:ban`, `categories:manage`, `moderation:rules`, `verification:review`, `settings:read`                 |           |   ✔   |      ✔      |
| `users:role`, `settings:write`                                                                               |           |       |      ✔      |
