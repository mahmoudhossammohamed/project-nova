# Privacy and visibility

Single source of truth: `services/api/src/common/privacy` (`VisibilityService`, `visibility.builders.ts`,
`RelationshipsService`). **Every read path must reuse these builders** – never re-implement a visibility
rule in a feature module. The rules below are tested against a real PostgreSQL in
`services/api/test/visibility.e2e-spec.ts`.

## Vocabulary

| Term            | Meaning                                                                          |
| --------------- | -------------------------------------------------------------------------------- |
| viewer          | The authenticated caller (`viewerId`) or an anonymous caller (`null`).           |
| author / owner  | The user that owns the video, project, story or comment.                         |
| follower        | An **accepted** `Follow` row. A pending `FollowRequest` is _not_ a follow.       |
| blocked         | A `Block` row in **either** direction between viewer and author.                 |
| ACTIVE account  | `User.status = ACTIVE`. Suspended, banned, pending-deletion and deleted are not. |
| private account | `User.isPrivate = true`.                                                         |

## Rules

### Videos – `videoVisibleWhere(viewerId)`

A video is visible when **all** hold:

1. `deletedAt IS NULL`, `publishedAt IS NOT NULL`, `processingStatus = READY`, `moderationStatus = ACTIVE`.
2. The author is ACTIVE and not blocked by / blocking the viewer.
3. The audience rule of `Video.visibility` is met:
   - `PUBLIC` – everybody, **except** content of private accounts, which only accepted followers and the author see.
   - `FOLLOWERS` – accepted followers and the author.
   - `PRIVATE` – only the author.

The author always passes rule 3 for their own content, so `videoVisibleWhere(me)` also returns my own
published videos. The owner's management views (drafts, processing, failed) use `videoOwnerWhere(ownerId)`
(everything not deleted and not removed by moderation) instead.

`videoAudienceWhere(viewerId)` is rule 3 alone, for entities whose lifecycle is validated elsewhere
(e.g. a saved/liked row whose video is joined separately).

### Projects – `projectVisibleWhere(viewerId)`

Not deleted, moderation ACTIVE, owner ACTIVE and not blocked, plus the same audience rule as videos
(`Project.visibility`, private-account rule).

### Stories – `storyVisibleWhere(viewerId, now?)`

`expiresAt > now`, `processingStatus = READY`, moderation ACTIVE, author ACTIVE and not blocked, plus the
audience rule. Expired stories are never visible through the builder even before the cleanup job runs.

### Comments – `commentVisibleWhere(viewerId)`

Not deleted, author ACTIVE and not blocked, the **parent video is visible to the viewer**
(`videoVisibleWhere`), and moderation is ACTIVE – or `PENDING_REVIEW` when the viewer is the author
(authors see their own comments while they are in review).

### Users – `userVisibleWhere(viewerId)`

For lists and search: ACTIVE and not blocked either way. **Private accounts are listed** (their header is
public, see below). Accounts that are suspended, banned, pending deletion or deleted never appear.

### Profiles – `getUserAccess` / `canViewUserContent`

`VisibilityService.getUserAccess(viewerId, target)` returns one of:

| Result        | When                                                      | Typical response                         |
| ------------- | --------------------------------------------------------- | ---------------------------------------- |
| `SELF`        | viewer is the target                                      | everything                               |
| `UNAVAILABLE` | target is not ACTIVE                                      | `404 NOT_FOUND`                          |
| `BLOCKED`     | a block exists in either direction                        | `404 NOT_FOUND` (never reveal the block) |
| `ALLOWED`     | public account, or private and followed by the viewer     | full profile and content                 |
| `PRIVATE`     | private account the viewer does not follow (or anonymous) | header only, `canViewContent = false`    |

`canViewUserContent` is `SELF || ALLOWED`. A private profile's header shows identity, bio, avatar and
counters; location, website, title, links, skills, interests and the cover are blanked, and followers /
following lists, videos, projects and stories are not returned (`403 PRIVATE_ACCOUNT` on the list
endpoints, per the contract). Use `resolveUserAccess` (pure) when the relation was already loaded in a
batch, as `UserPresenter` does.

### Restricted accounts as viewers

Suspended / banned / pending-deletion accounts may only call the routes marked `@AllowRestricted()`
(see AUTHENTICATION.md), so a restricted viewer never reaches a read path.

## Using the builders

```ts
const where: Prisma.VideoWhereInput = {
  AND: [this.visibility.videoVisibleWhere(viewerId), { categoryId }],
};
const videos = await this.prisma.video.findMany({ where /* … */ });
```

- Builders return fragments for **one model**. Combine with `AND: [...]`; never spread two builders into the
  same object (their keys, e.g. `OR`, collide).
- They are plain relation filters evaluated by PostgreSQL – there is no cache that can serve stale
  visibility. A new block or an unfollow is honoured by the next query.
- Pass `null` for anonymous callers (`@OptionalAuth()` routes).
- For single-entity endpoints, query with the builder and answer `404 NOT_FOUND` when no row matches. Do not
  distinguish "does not exist" from "not allowed" – that would leak existence.

## Relationships – `RelationshipsService`

`getRelations(viewerId, userIds[])` returns `Map<userId, UserRelation>` with
`{ isFollowing, isFollowedBy, isFollowRequested, isBlocked, isMutual }` using **three** queries regardless
of the list size (follows, follow requests, blocks). `isBlocked` is true if either side blocked the other.
`NO_RELATION` is the all-false value for anonymous viewers.

Other helpers: `getRelation`, `isBlockedEitherWay(a, b)`, `isFollowing`, `getBlockedUserIds(viewerId)`
(both directions, Redis-cached for 30 s) and `invalidateBlockCache(...userIds)`.
**The social module must call `invalidateBlockCache(blockerId, blockedId)` after creating/removing a block.**
The builders do not use this cache (they query the live tables); only `getBlockedUserIds` consumers do.

## Account-level privacy behaviours

- **Private → public** (`PATCH /me/privacy`): in one transaction every pending follow request becomes a
  `Follow` row and the follower/following counters are updated. Requests from blocked or non-ACTIVE
  requesters are cancelled instead. (The social module should notify accepted requesters with
  `FOLLOW_REQUEST_ACCEPTED`.)
- **Public → private**: existing followers stay; new follows become requests.
- **Pending deletion**: the profile is hidden from everybody (`UNAVAILABLE`) immediately; see
  DATABASE.md "Account deletion".
- **Messages** are only reachable by the participants of a conversation (REST and WebSocket); moderators and
  admins cannot read chat content (ARCHITECTURE.md §10). Data exports contain message _counts_ only, never
  bodies.
- **Audit logs** contain ids and action metadata, never secrets, tokens or message bodies.
