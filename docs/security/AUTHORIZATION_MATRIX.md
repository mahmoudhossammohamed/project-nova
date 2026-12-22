# Authorization and permissions matrix

Enforcement: global guards in this order — `FeatureFlagGuard` → `JwtAuthGuard` → `AppThrottlerGuard` → `PermissionsGuard`
(`services/api/src/app.module.ts`). Authorization is decided **on the server** from the user's _current_ role/status
(database, ≤ 10 s Redis snapshot invalidated on change), never from the JWT claim and never from what the client shows.
Source of truth for roles and permissions: `packages/shared-contracts/src/permissions.ts` (`ROLE_PERMISSIONS`); the
reviewed list of every route and its authorization mode is `services/api/test/route-inventory.snapshot.json`
(a new route cannot ship as `public` or without admin permissions without changing that file in review).

## 1. Actors

| Actor                   | Who                                                        | How it is represented                                                                              | Can grant itself more?                    |
| ----------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Guest**               | anonymous caller                                           | no token; only `@Public` / `@OptionalAuth` routes                                                  | no                                        |
| **User**                | any signed-in individual                                   | `role = USER`                                                                                      | no                                        |
| **Creator**             | user whose creator verification was approved               | `role = USER`, `accountType = CREATOR` (set by an approved verification, cleared on revoke/expiry) | no — never self-assigned                  |
| **Business account**    | user whose business/organisation verification was approved | `role = USER`, `accountType = BUSINESS`                                                            | no                                        |
| **Support agent**       | staff who help users                                       | `role = SUPPORT`                                                                                   | no                                        |
| **Moderator**           | staff who handle reports                                   | `role = MODERATOR`                                                                                 | no                                        |
| **Administrator**       | staff who manage the platform                              | `role = ADMIN`                                                                                     | no                                        |
| **Super administrator** | owners of the platform                                     | `role = SUPER_ADMIN` (the last one can never be demoted or delete itself)                          | only another super admin may change roles |

Creator / business / verified badge are **capabilities of an individual account**, not roles: they unlock product
features (analytics, badge) and carry **no administrative permission**. Verification never changes `role`
(tests: `test/verification-lifecycle.e2e-spec.ts` “approving … NEVER the role”, `test/access-control.e2e-spec.ts`).

Account **status** further limits what any role can do:

| Status                 | Sign-in | Reads | Writes | Notes                                                                                                              |
| ---------------------- | :-----: | :---: | :----: | ------------------------------------------------------------------------------------------------------------------ |
| `ACTIVE`               |    ✔    |   ✔   |   ✔    |                                                                                                                    |
| `PENDING_VERIFICATION` |    ✔    |   ✔   |   ✘    | only with `AUTH_REQUIRE_VERIFIED_EMAIL`; `403 ACCOUNT_PENDING_VERIFICATION`; becomes ACTIVE on e-mail confirmation |
| `RESTRICTED`           |    ✔    |   ✔   |   ✘    | staff action `restrict`; `403 ACCOUNT_RESTRICTED`; appeals, logout, deletion stay open                             |
| `SUSPENDED`            |    ✔    |   ✘   |   ✘    | only `@AllowRestricted` routes (own status, appeals, logout, deletion)                                             |
| `BANNED`               |    ✔    |   ✘   |   ✘    | same allow-list                                                                                                    |
| `PENDING_DELETION`     |    ✔    |   ✘   |   ✘    | signing in again cancels the deletion                                                                              |
| `DELETED`              |    ✘    |   ✘   |   ✘    | tokens answer `401`                                                                                                |

`PENDING_VERIFICATION` and `RESTRICTED` accounts stay visible to other users; the others are hidden
(`common/auth/account-status.ts`).

## 2. Permission matrix (administrative)

| Permission                              | User | Support |     Moderator      | Admin | Super admin | Used for                                            |
| --------------------------------------- | :--: | :-----: | :----------------: | :---: | :---------: | --------------------------------------------------- |
| `users:read`                            |      |    ✔    |         ✔          |   ✔   |      ✔      | user list / detail / activity                       |
| `content:read`                          |      |    ✔    |         ✔          |   ✔   |      ✔      | admin video / comment views, hashtags               |
| `analytics:read`                        |      |         |         ✔          |   ✔   |      ✔      | dashboards                                          |
| `audit:read`                            |      |         |         ✔          |   ✔   |      ✔      | audit log                                           |
| `moderation:review`                     |      |         |         ✔          |   ✔   |      ✔      | cases, notes, warnings, appeals                     |
| `users:suspend`                         |      |         | ✔ (temporary only) |   ✔   |      ✔      | suspend, **restrict**, restore, **revoke sessions** |
| `content:remove`                        |      |         |         ✔          |   ✔   |      ✔      | remove / restore videos and comments                |
| `users:ban`                             |      |         |                    |   ✔   |      ✔      | ban, lift bans, indefinite suspension               |
| `categories:manage`, `moderation:rules` |      |         |                    |   ✔   |      ✔      | taxonomy, automated rules                           |
| `verification:review`                   |      |         |                    |   ✔   |      ✔      | approve / reject / revoke verification              |
| `settings:read`                         |      |         |                    |   ✔   |      ✔      | feature flags and limits (read)                     |
| `users:role`                            |      |         |                    |       |      ✔      | change roles                                        |
| `settings:write`                        |      |         |                    |       |      ✔      | change feature flags and limits                     |

Invariant (tested): every role has at least the permissions of the role below it on the staff ladder
(`SUPPORT ⊂ MODERATOR ⊂ ADMIN ⊂ SUPER_ADMIN`); `users:role` and `settings:write` belong to the super administrator alone.
**Least privilege:** support agents can look but not touch — no sanctions, no removals, no audit log, no analytics.

Administrative boundaries enforced by `EnforcementService` (the only code that changes users/content for staff):

- nobody acts on themselves (`CANNOT_TARGET_SELF`), and nobody acts on an account of equal or higher rank (`ROLE_RANK`);
- a moderator can only suspend for a limited time; bans and un-bans need `users:ban`;
- role changes need `users:role`; the last `SUPER_ADMIN` can never be demoted (row lock);
- a reviewer cannot review their own verification request, and an appeal is decided by a **different** reviewer than
  the original decision whenever one exists (also for moderation appeals);
- every mutation writes an immutable `ModerationAction` and an audit entry **in the same transaction**;
- with `STAFF_REQUIRE_MFA` (default **on in production**) permission-protected routes answer
  `403 MFA_ENROLLMENT_REQUIRED` until the staff member has enrolled a TOTP factor.

## 3. Resource-level rules (non-administrative)

| Resource                                                     | Rule                                                                                                                       | Evidence                                        |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Own account, sessions, settings                              | only the owner; sessions of other users answer `404` (no oracle)                                                           | `token-lifecycle`, `security` e2e               |
| Videos, comments, projects, stories                          | owner edits/deletes; others `403/404`; private/follower-only visibility enforced in every query (`visibility.builders.ts`) | `security` (IDOR matrix), `visibility` e2e      |
| Private accounts                                             | content only for approved followers; header info for others                                                                | `visibility` e2e                                |
| Blocks                                                       | a block in either direction hides content and forbids follow/message                                                       | `social`, `visibility` e2e                      |
| Conversations / messages                                     | membership checked on every REST call **and** every socket event; moderators cannot read private message content           | `messaging` e2e                                 |
| Uploads                                                      | the upload belongs to the caller; a completed upload can only be claimed by its owner for its purpose                      | `uploads`, `upload-security` e2e                |
| Private media (chat, verification, non-public video sources) | only through short-lived HMAC-signed URLs minted after an authorization check                                              | `uploads`, `security`, `verification-lifecycle` |
| Verification evidence                                        | applicant sees a count; reviewers get signed URLs; deleted after the retention period                                      | `verification-lifecycle` e2e                    |
| Internal callbacks                                           | `X-Internal-Token` (constant-time compare), never reachable through the proxy                                              | `route-inventory`, `security` e2e               |

## 4. Route classes

| Class         | Decorator                  | Who reaches it                                                           |
| ------------- | -------------------------- | ------------------------------------------------------------------------ |
| default       | _(none)_                   | ACTIVE users (read-only statuses for `GET`/`HEAD` only)                  |
| public        | `@Public()`                | anyone (login, register, refresh, reset, provider list, social login …)  |
| optional      | `@OptionalAuth()`          | anyone; personalised when a valid token is sent (a bad token is `401`)   |
| restricted-ok | `@AllowRestricted()`       | any non-deleted account: own status, logout, sessions, appeals, deletion |
| permissioned  | `@RequirePermissions(...)` | roles holding **all** listed permissions (+ MFA for staff in production) |
| feature-gated | `@RequireFeature(key)`     | `404 FEATURE_DISABLED` while the flag is off                             |
| internal      | `InternalTokenGuard`       | the video worker only                                                    |

Automated guards against drift (`test/route-inventory.e2e-spec.ts`): every `/admin/**` route is authenticated **and**
permissioned; `public`/`optional` routes never sit under `/admin`, `/me`, `/notifications`, `/conversations` or
`/analytics`; restricted-ok routes are limited to the reviewed self-service paths; `/internal/**` always carries the
internal-token guard.

## 5. Tests

| Concern                                                             | Suite                                                                                    |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Matrix on every admin route                                         | `test/admin-permissions.e2e-spec.ts`                                                     |
| Support role, privilege escalation, mass assignment, account states | `test/access-control.e2e-spec.ts`                                                        |
| Unauthenticated / expired / revoked                                 | `test/auth.e2e-spec.ts`, `test/token-lifecycle.e2e-spec.ts`                              |
| IDOR / cross-user access                                            | `test/security.e2e-spec.ts`, `test/visibility.e2e-spec.ts`, `test/messaging.e2e-spec.ts` |
| Staff MFA enforcement                                               | `test/mfa.e2e-spec.ts`, `src/common/auth/permissions.guard.spec.ts`                      |
| Route inventory                                                     | `test/route-inventory.e2e-spec.ts`                                                       |
