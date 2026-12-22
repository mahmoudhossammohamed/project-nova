# Token lifecycle

Implementation: `services/api/src/common/auth/access-token.service.ts` (access JWT),
`services/api/src/modules/auth/session.service.ts` (refresh tokens / sessions),
`services/api/src/common/auth/account-state.service.ts` (revocation + live account state),
`services/api/src/modules/auth/one-time-token.service.ts` (e-mail / reset tokens).
Tests: `src/common/auth/access-token.service.spec.ts`, `test/auth.e2e-spec.ts`, `test/token-lifecycle.e2e-spec.ts`,
`test/security.e2e-spec.ts` (JWT validation).

## Responsibilities

| Token                     | Proves                                           | Format                                                          | Lifetime                                | Stored server-side                                 | Revocable                                 |
| ------------------------- | ------------------------------------------------ | --------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------- | ----------------------------------------- |
| **Access token**          | "this request belongs to session `sid` of `sub`" | JWT, HS256, `kid` header, claims `sub role sid iss aud iat exp` | `JWT_ACCESS_TTL` (15 min, 1 min – 24 h) | nothing (session revocation is looked up in Redis) | indirectly: its session is marked revoked |
| **Refresh token**         | "the holder may renew session `sid`"             | opaque, 256-bit random, base64url                               | `REFRESH_TOKEN_TTL_DAYS` (30 d)         | SHA-256 digest + family id + device metadata       | yes (family revocation, reuse detection)  |
| E-mail verification       | control of the inbox                             | opaque 256-bit                                                  | 24 h                                    | SHA-256 digest, single use                         | replaced by a newer one                   |
| Password reset            | control of the inbox                             | opaque 256-bit                                                  | 60 min                                  | SHA-256 digest, single use                         | replaced by a newer one; consumed on use  |
| E-mail change             | control of the new inbox                         | opaque 256-bit                                                  | 24 h                                    | SHA-256 digest, single use                         | replaced by a newer one                   |
| Phone one-time code       | control of the phone                             | 6 digits                                                        | 10 min, 5 attempts                      | keyed HMAC of the code only                        | newest request wins, consumed on use      |
| MFA code                  | possession of the authenticator                  | TOTP (RFC 6238, SHA-1, 6 digits, 30 s, ±1 step)                 | one time step                           | encrypted shared secret + `lastUsedStep`           | each step usable once                     |
| MFA recovery code         | possession of a printed backup                   | `xxxx-xxxx-xxxx-xxxx` (80 bits)                                 | until used                              | SHA-256 digest                                     | single use; regenerate invalidates all    |
| Signed media / upload URL | permission for one object                        | HMAC token bound to key, content type, size and expiry          | seconds – minutes                       | nothing                                            | expires                                   |

Access tokens carry **no personal data** (no e-mail, no profile). The `role` claim is informational only: the guard
ignores it and loads the user's current role and status (Redis snapshot, TTL 10 s, invalidated on every change).
Plain tokens are returned or mailed exactly once; the database can never reveal them.

## Access-token validation

`AccessTokenService.verify` (used by the HTTP guard **and** the WebSocket handshake) enforces, in this order:

1. structure and signature – HS256 only (`alg: none`, HS512 and key-confusion tokens are refused);
2. `iss = nova-api`, `aud = nova-clients`;
3. `exp` (with the distinct error `TOKEN_EXPIRED`, so clients refresh instead of logging out);
4. `sub` and `sid` are present strings;
5. the signing key: the `kid` header selects the key – a token naming a key is only tried against that key, tokens
   without `kid` (issued before rotation support) are tried against every configured key.

After validation `JwtAuthGuard` additionally requires: the account exists and is not `DELETED`, the session `sid` has
not been revoked (Redis key `auth:sess-revoked:<sid>`, TTL = access TTL + 60 s; PostgreSQL `refresh_tokens` while
Redis is down or just back), and the account status allows the route.

## Signing-key rotation (documented procedure)

`JWT_ACCESS_SECRET` signs; `JWT_ACCESS_SECRET_PREVIOUS` (comma separated) only verifies. The `kid` is the first 8 hex
characters of SHA-256 of the secret (it does not reveal the secret). Production refuses secrets shorter than 32
characters, placeholders, and a previous list that contains the active key.

| Step | Action                                                                                                              | Effect                                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1    | Generate `openssl rand -base64 48`. Set `JWT_ACCESS_SECRET_PREVIOUS=<old>` and `JWT_ACCESS_SECRET=<new>`; roll out. | New tokens use the new key; tokens signed with the old key keep working. |
| 2    | Wait at least `JWT_ACCESS_TTL` (15 min) plus the deployment window.                                                 | Every old-key access token has expired.                                  |
| 3    | Remove `JWT_ACCESS_SECRET_PREVIOUS`; roll out.                                                                      | Old-key tokens are rejected. Refresh tokens are unaffected (opaque).     |

Emergency rotation (suspected key compromise): set only the new `JWT_ACCESS_SECRET` (leave the previous list empty) –
every access token is invalid immediately, clients silently refresh with their refresh tokens. If refresh tokens may
also be compromised, additionally run `UPDATE refresh_tokens SET "revokedAt" = now() WHERE "revokedAt" IS NULL` (forces
every user to sign in again). Rotate on a schedule at least every 12 months. Tested: `test/token-lifecycle.e2e-spec.ts`
(“signing-key rotation”).

The media-signing secret (`MEDIA_SIGNING_SECRET`) and the internal callback token (`INTERNAL_API_TOKEN`) are separate
secrets; the internal token must differ from the JWT secret (checked at boot).

## Refresh tokens, sessions and rotation

A **session** is a refresh-token _family_ (`familyId` = the JWT `sid`). Every use of a refresh token rotates it:

```
login        → family F, token R1, access token(sid=F)
refresh(R1)  → R1.replacedById = R2 (conditional update), R2 issued, new access token
refresh(R1)  → REUSE: family F revoked, Redis marks sid=F revoked (access tokens die at once),
               audit `auth.refresh_token_reuse` + metric, 401 REFRESH_TOKEN_REUSED
```

- Rotation is atomic (`UPDATE … WHERE replacedById IS NULL AND revokedAt IS NULL`); two parallel refreshes cannot both win –
  the loser is treated as reuse. There is deliberately no grace window (it would weaken theft detection); clients must
  serialise their refreshes.
- Expired refresh tokens answer `401 TOKEN_EXPIRED`, unknown/revoked `401 TOKEN_INVALID`.
- Logout revokes the presented token's family (or the caller's current session); `logout-all` revokes all families.
- Password change/reset, role change, suspension, ban, deletion request, enabling/disabling MFA, and the social
  pre-hijacking defence revoke sessions (`SessionService.revokeAllForUser`).
- Staff can sign a user out everywhere with `POST /admin/users/:id/revoke-sessions` (audited, rank-checked).
- Maintenance job `PruneExpiredTokensTask` deletes refresh tokens, one-time tokens and phone codes one day after expiry.

## Devices

`GET /auth/sessions` lists the caller's active sessions (device name, IP, created, last used, `isCurrent`);
`DELETE /auth/sessions/:id` revokes one (404 for foreign ids – no IDOR oracle). A sign-in from a device **and** network
the account has never used is recorded as `auth.suspicious_login`, counted in `nova_security_events_total` and e-mailed to
the owner (`SECURITY_NEW_DEVICE_ALERTS`).

## Client storage and exposure rules

- **Mobile:** both tokens live only in `flutter_secure_storage` (Android Keystore / iOS Keychain) via `SecureTokenStore`;
  never in preferences, URLs, analytics or logs.
- **Admin dashboard (BFF):** tokens stay in encrypted httpOnly cookies; the browser never sees them.
- **Server:** pino redacts `authorization`, cookies, `token`, `accessToken`, `refreshToken`, `password*`, `mfaCode`,
  `recoveryCode`, `idToken`, `code`, `otp`, `phone`, `secret` (also one level deep); query strings are not logged; audit
  metadata drops secret-looking keys; error responses never echo tokens. `/auth/*`, `/me/*` and `/admin/*` responses send
  `Cache-Control: no-store`.
- Authentication tokens are only accepted in the `Authorization: Bearer` header, never in query strings (signed media
  URLs are a separate, object-scoped mechanism).
