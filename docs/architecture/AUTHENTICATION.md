# Authentication and account security

Implementation: `services/api/src/modules/auth` (flows) and `services/api/src/common/auth` (guards, decorators,
account-state cache). The wire format is defined by `docs/api/API_CONTRACT.md` §3.1; this document explains
how it works and what feature modules must do.

## Tokens

| Token          | Format                                                               | Lifetime                                | Stored                                                 |
| -------------- | -------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------ |
| Access token   | JWT HS256 `{ sub, role, sid, iat, exp }` + `kid` header, `iss`/`aud` | `JWT_ACCESS_TTL` (default 15 m)         | not stored (stateless, but see "Live account state")   |
| Refresh token  | opaque, 256-bit random, base64url (43 chars)                         | `REFRESH_TOKEN_TTL_DAYS` (default 30 d) | only the SHA-256 hex digest (`RefreshToken.tokenHash`) |
| Verification   | opaque 256-bit, single use                                           | `EMAIL_VERIFICATION_TTL_HOURS` (24 h)   | SHA-256 digest in `AuthToken`                          |
| Password reset | opaque 256-bit, single use                                           | `PASSWORD_RESET_TTL_MINUTES` (60)       | SHA-256 digest in `AuthToken`                          |
| Email change   | opaque 256-bit, single use, carries `newEmail`                       | same as verification                    | SHA-256 digest in `AuthToken` (`EMAIL_CHANGE`)         |

`sid` (session id) equals the refresh-token **family id**; it ties an access token to its session.
`AuthResponse = { user: MeView, tokens: { accessToken, refreshToken, expiresIn, tokenType: 'Bearer' } }`.
Plain tokens are only ever returned/mailed once; the database cannot reveal them.

## Passwords

Argon2id via the `argon2` package (prebuilt binaries work on Linux/macOS/Windows; no node-gyp needed).
Parameters come from `ARGON2_MEMORY_KIB` (19 456 KiB), `ARGON2_TIME_COST` (2), `ARGON2_PARALLELISM` (1);
production refuses weaker settings. Policy (`common/validation/password-policy.ts`): 8–128 characters, at least one
letter and one digit, and not equal to the account's email/username. A weak password answers
`400 WEAK_PASSWORD` with `details: [{ field, message }]`.

Login is constant-ish time: when the account does not exist the server still verifies the password against a
precomputed dummy Argon2 hash, and every failure is the same `401 INVALID_CREDENTIALS`.
Password hashes are never selected into responses and never logged.

## Session lifecycle

```
register / login ──► new family F, refresh token R1 (+ access token with sid = F)
refresh(R1)      ──► R1.replacedById = R2, R2 issued in family F, new access token
refresh(R1) again──► REUSE DETECTED: all tokens of family F revoked → 401 REFRESH_TOKEN_REUSED
```

`SessionService.decideRotation` (pure, unit-tested) maps a presented refresh token to
`ROTATE | REUSED | REVOKED | EXPIRED`:

- **Rotation** happens inside a transaction with a conditional update (`WHERE replacedById IS NULL AND revokedAt IS NULL`),
  so two concurrent refreshes with the same token cannot both succeed – the loser is treated as reuse.
- **Reuse** (an already-rotated token is presented) revokes the **whole family** and writes an
  `auth.refresh_token_reuse` audit entry. The session's still-valid access tokens are cut off immediately
  through the Redis marker `auth:sess-revoked:<sid>` (TTL = access TTL + 60 s). While Redis is down, and for one
  marker lifetime after it returns, the session's refresh-token family is checked in PostgreSQL instead.
- There is **no grace window** for a client that lost the response of a successful refresh: it must log in
  again. (A grace window would weaken theft detection; mobile clients should serialise refreshes.)
- Each refresh stores `deviceName`, `ipAddress`, `userAgent` and updates `lastUsedAt`.
- `logout` revokes the family of the presented refresh token (body is optional – without it, the caller's
  current session from the access token is revoked); `logout-all` revokes every family of the user and marks
  all sessions revoked. `change-password` and `reset-password` revoke the other sessions / all sessions.
- `GET /auth/sessions` lists active families (`isCurrent` marks the caller's); `DELETE /auth/sessions/:id` is
  idempotent and only touches the caller's own sessions (foreign ids answer `404`).

## Account flows

- **Register** – one transaction creates `User`, `Profile` and `UserSettings`. Email and username are
  normalised to lowercase; reserved usernames (and the `deleted_` prefix) are rejected. Duplicates answer
  `409 EMAIL_TAKEN` / `409 USERNAME_TAKEN`. `REGISTRATION_OPEN=false` (env default) or the `registration.open` app setting off
  answers `403 FORBIDDEN`. A verification mail is queued.
- **Login** – `identifier` (email or username; `email`/`username` are accepted as aliases) + `password`.
  Failed attempts are counted per `identifier+IP` (`LOGIN_MAX_FAILED_ATTEMPTS`, default 5 per
  `LOGIN_FAILURE_WINDOW_SECONDS`, default 15 min) and per account across all IPs (4× the limit); a lockout
  answers `429 RATE_LIMITED` + `Retry-After`. The route is additionally covered by the per-IP `auth` throttle.
  Successful login resets the counters. Without Redis (down, or full and refusing writes) sign-in, MFA and
  e-mail-code checks answer `503`.
- **PENDING_DELETION accounts** that log in **cancel the deletion** (status back to ACTIVE, an
  `account-deletion-cancelled` mail is sent, audit `account.deletion_cancelled`).
- **Email verification** – `POST /auth/verify-email {token}`; `POST /auth/resend-verification` invalidates the
  previous token. Verification is single use and TTL-bound; expired/used/unknown tokens → `400 TOKEN_INVALID`
  / `TOKEN_EXPIRED`. Use `@RequireVerifiedEmail()` on routes that need a verified email
  (`403 EMAIL_NOT_VERIFIED`).
- **Forgot / reset password** – `forgot-password` always answers `202` (no user enumeration); work happens after
  the response so timing does not leak existence either, and a 60 s per-account cooldown prevents mail
  flooding. `reset-password {token, newPassword}` is single use, revokes **all** sessions and writes
  `auth.password_reset`.
- **Change password** – requires the current password (`403 INVALID_CREDENTIALS` otherwise), revokes all
  other sessions, keeps the current one.
- **Email change** – `POST /me/email/change` requires re-authentication and mails a token to the **new** address;
  `POST /me/email/confirm {token}` (public, so it works from a browser link) applies it. Uniqueness is
  re-checked at confirmation (`409 EMAIL_TAKEN`).
- **Username availability** – `GET /auth/username-available?username=` (public, throttled).

## Request pipeline and guards

Global guards run in this order (`AppModule`, `APP_GUARD`):

1. `FeatureFlagGuard` – `@RequireFeature('key')`: `404 FEATURE_DISABLED` when the setting is off.
2. `JwtAuthGuard` – authentication and account-state checks.
3. `AppThrottlerGuard` – default rate limit or `@ThrottlePreset('auth' | 'sensitive')`.
4. `PermissionsGuard` – `@RequirePermissions(...)` against `ROLE_PERMISSIONS`
   (`403 INSUFFICIENT_PERMISSIONS`, `details.required`).

Decorators (`common/auth`):

| Decorator                              | Effect                                                                                    |
| -------------------------------------- | ----------------------------------------------------------------------------------------- |
| _(none)_                               | Authentication required.                                                                  |
| `@Public()`                            | No authentication.                                                                        |
| `@OptionalAuth()`                      | Authenticates when a bearer token is sent (bad token → 401), otherwise anonymous.         |
| `@AllowRestricted()`                   | Reachable by SUSPENDED / BANNED / PENDING_DELETION accounts.                              |
| `@RequirePermissions(p, ...)`          | Needs **all** listed permissions of the user's current role.                              |
| `@RequireVerifiedEmail()`              | Needs a verified email.                                                                   |
| `@RequireFeature('k')`                 | Needs the boolean `AppSetting` `k` to be on.                                              |
| `@CurrentUser()` / `('id')`            | `AuthUser` (`{ id, role, status, sessionId, emailVerified }`) or one property.            |
| `@ThrottlePreset('auth'\|'sensitive')` | Replaces the default throttle for the route (`sensitive` is per user when authenticated). |

### Live account state

The JWT proves _who_, but status and role are read from the database on every request through
`AccountStateService` (Redis snapshot, TTL 10 s). The `role` inside the token is ignored. Consequences:

- DELETED users (and revoked sessions) get `401` even with an unexpired access token.
- **SUSPENDED** until `suspendedUntil`: the first request after expiry lifts the suspension automatically
  (status back to ACTIVE) – no cron needed. **BANNED** is permanent until staff changes it.
- Restricted accounts (SUSPENDED, BANNED, PENDING_DELETION) can authenticate but only reach
  `@AllowRestricted()` routes: `GET /me`, `POST /auth/logout`, `/auth/logout-all`, `GET/DELETE /auth/sessions…`,
  `POST /me/delete`, `/me/delete/cancel` and `/me/reauth/email-code` (deletion only), `/me/moderation`, `/me/appeals*`. Everything else answers
  `403 ACCOUNT_SUSPENDED | ACCOUNT_BANNED | ACCOUNT_PENDING_DELETION` with `details`
  (`suspendedUntil`, `reason`, `deletionScheduledAt`).

**Obligation for every module that changes a user's `status`, `role`, `suspendedUntil` or `emailVerifiedAt`
(admin/moderation):** call `AccountStateService.invalidate(userId)` right after the write, and
`markSessionsRevoked(sessionIds)` when sessions are revoked, so the change applies immediately rather than
after the 10 s cache expiry.

## Rate limiting

- Default: `THROTTLE_LIMIT` per `THROTTLE_TTL_SECONDS` per client (Redis storage – shared across API instances).
- `auth` preset (per IP; whole `AuthController`): `THROTTLE_AUTH_LIMIT` per `THROTTLE_AUTH_TTL_SECONDS`.
- `sensitive` preset (per user, else per IP): `THROTTLE_SENSITIVE_LIMIT` per `THROTTLE_SENSITIVE_TTL_SECONDS` – used
  for forgot/change password, username change, email change, data export, account deletion.
- Behind a proxy set `TRUST_PROXY` correctly, otherwise every client shares the proxy's IP.
- Exceeding a limit answers `429 RATE_LIMITED` with `Retry-After`.

## Audit trail

`AuditService` records (id/metadata only, never secrets): `auth.register`, `auth.login`, `auth.login_failed`,
`auth.logout`, `auth.logout_all`, `auth.password_changed`, `auth.password_change_failed`, `auth.password_reset`,
`auth.refresh_token_reuse`, `auth.email_verified`, `auth.session_revoked`, `user.username_changed`,
`user.email_change_requested`, `user.email_changed`, `account.deletion_requested`,
`account.deletion_cancelled`, `account.purged`.

## Seeding the first admin

`npm run prisma:seed -w @nova/api` creates a SUPER_ADMIN when `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` are
set (verified email). In production it refuses weak/placeholder passwords. It is idempotent.

## Hardening checklist for production

- Random `JWT_ACCESS_SECRET`, `INTERNAL_API_TOKEN`, `MEDIA_SIGNING_SECRET` (≥ 32 chars; boot fails otherwise).
- `MAIL_PROVIDER=smtp`, `APP_PUBLIC_URL` pointing at the web app that serves `/verify-email`,
  `/reset-password` and `/confirm-email-change`.
- Strict `CORS_ORIGINS` (no wildcard), correct `TRUST_PROXY`, TLS terminated in front of the API.
- Rotate `JWT_ACCESS_SECRET` with the zero-downtime procedure in
  [`docs/security/TOKEN_LIFECYCLE.md`](../security/TOKEN_LIFECYCLE.md) (`JWT_ACCESS_SECRET_PREVIOUS`); refresh tokens are
  opaque and unaffected.
- Complete list: [`docs/security/PRODUCTION_CHECKLIST.md`](../security/PRODUCTION_CHECKLIST.md).

## Two-factor authentication (TOTP)

Implementation: `modules/auth/mfa/mfa.service.ts`, `common/crypto/totp.ts`. Optional for users, **required for staff in
production** (`STAFF_REQUIRE_MFA`: permission-protected routes answer `403 MFA_ENROLLMENT_REQUIRED` until enrolled).

- **Enrolment:** Both steps require verified email. `POST /auth/mfa/setup` creates a pending 160-bit secret (encrypted at rest, shown once as base32 +
  `otpauth://` URI); `POST /auth/mfa/enable {code}` confirms it, marks MFA on (`User.mfaEnabled`), returns ten single-use
  recovery codes (80 bits each, stored as SHA-256) **once**, revokes the account's other sessions and e-mails a notice.
- **Sign-in:** `POST /auth/login` (and `POST /auth/oauth/:provider`) take optional `mfaCode` / `recoveryCode`. After a
  _correct_ password without a code the API answers `401 MFA_REQUIRED` and opens no session; wrong/replayed codes answer
  `401 MFA_INVALID`. One request carries everything, so there is no challenge token to steal.
- **Replay and brute force:** a 30-second time step (and any earlier one) can be accepted only once (`lastUsedStep`,
  conditional update); failures share the budget `LOGIN_MAX_FAILED_ATTEMPTS` per `LOGIN_FAILURE_WINDOW_SECONDS` per user
  (`429` + `Retry-After`, `auth.mfa_locked_out`); the window is ±1 step.
- **Changing the factor:** disabling MFA or regenerating recovery codes needs the password (when the account has one) **and**
  a valid second factor. Every change is audited (`auth.mfa_enabled`, `auth.mfa_disabled`, `auth.mfa_recovery_code_used`)
  and counted as a security event.
- **Lost authenticator:** use a recovery code; if none are left the account needs staff-assisted recovery (verify identity
  out of band, then a super admin deletes the `user_mfa` row) – this is deliberately manual.

## Phone verification

Implementation: `modules/auth/phone/phone.service.ts`, `common/sms`. Both steps require verified email. `POST /auth/phone/request {phone}` → SMS with a
six-digit code (10 min, 5 attempts, resend cooldown 60 s, 5 codes/hour/user); `POST /auth/phone/verify {code}`;
`DELETE /auth/phone` (password). Numbers are normalised to E.164, stored AES-256-GCM encrypted with an HMAC blind index
(unique among verified numbers) and shown masked. A number verified by another account is accepted silently and simply
cannot be redeemed (no enumeration, nothing sent to the real owner). The feature answers `404 FEATURE_DISABLED` when
`SMS_PROVIDER` is unset (production default). A verified phone is a verification _level_ only: it grants no permission.

## Social login (OpenID Connect)

Implementation: `modules/auth/oauth/*`. The client signs in with Google / Apple / a generic OIDC provider and posts the ID
token to `POST /auth/oauth/:provider`; the API verifies signature (provider JWKS), `iss`, `aud` (= configured client ids),
`exp`, asymmetric algorithms only, and the nonce when sent. The identity is `(provider, sub)`.
Account linking rules:

| Situation                                               | Result                                                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| identity already linked                                 | sign in (MFA enforced if enrolled)                                                         |
| provider e-mail not verified / missing                  | `400 OAUTH_TOKEN_INVALID`, nothing created or linked                                       |
| no local account with that e-mail                       | create a verified, passwordless (`!unusable:` hash) `ACTIVE` account                       |
| local account with that e-mail, e-mail **verified**     | link                                                                                       |
| local account with that e-mail, e-mail **not verified** | pre-hijacking defence: destroy its password, revoke its sessions, mark verified, then link |
| deleted account                                         | refused                                                                                    |

The same linking rules apply if a registration wins the race to create the account. When OAuth or password reset
claims an unverified account, it also clears previous MFA secrets, recovery codes, phone data and outstanding
email-change links in the claim transaction. Verified accounts keep their factors.

Social-only accounts can add a password through the reset flow. Until then, `POST /me/delete` and `/me/email/change`
require MFA if enrolled. Otherwise `POST /me/reauth/email-code` sends a code to the current inbox, bound to the
account, session, address and action. Redis holds a keyed digest for ten minutes; one success or five failures
invalidate the code. A new code can be requested after 60 seconds.
Providers are enabled by listing client ids (`OAUTH_GOOGLE_CLIENT_IDS`, `OAUTH_APPLE_CLIENT_IDS`,
`OAUTH_OIDC_ISSUER` + `OAUTH_OIDC_CLIENT_IDS`). Mobile Google/Apple SDK integration is a client task; the server side is
complete and tested with locally generated keys (live provider calls were not exercised).

## Account states

`ACTIVE`, `PENDING_VERIFICATION`, `RESTRICTED`, `SUSPENDED`, `BANNED`, `PENDING_DELETION`, `DELETED` — behaviour per state
in [`AUTHORIZATION_MATRIX.md`](../security/AUTHORIZATION_MATRIX.md). `AUTH_REQUIRE_VERIFIED_EMAIL=true` starts new
accounts as `PENDING_VERIFICATION` (read-only) until the e-mail link is used; a password reset also activates them.
Read-only states are enforced centrally in `JwtAuthGuard` (every non-`GET/HEAD` request outside `@AllowRestricted`
routes is refused), so new write endpoints are protected by default.

## Monitoring of authentication

`SecurityEventsService` records every event in the audit log, increments `nova_security_events_total{event}` and logs a
`warn` line for the severe ones: `LOGIN_FAILED`, `LOGIN_LOCKED_OUT` (once per window), `LOGIN_SUSPICIOUS` (new device **and**
network; e-mail to the owner), `REFRESH_REUSE`, `MFA_*`, `OTP_FAILED`, `OAUTH_FAILED`, `OAUTH_LINKED`, `UPLOAD_REJECTED`,
`MALWARE_DETECTED`. Password / MFA / phone changes also e-mail a `security-alert` to the account owner. Alert rules:
`infrastructure/monitoring/prometheus/alerts.yml` (`nova-security`).
