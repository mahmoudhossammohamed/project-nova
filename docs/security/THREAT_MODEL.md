# Threat model

Method: STRIDE per trust boundary, ranked with OWASP ASVS L2 / OWASP API Security Top 10 (2023) in mind. Scope: API
(`services/api`), video worker, admin dashboard, mobile app, PostgreSQL, Redis, object storage, SMTP/SMS/OIDC providers.
"Evidence" points to code and automated tests; anything not backed by code or a test is listed under **Residual risk**.

## 1. Assets

| Asset                                                    | Why it matters             | Class (see [DATA_PROTECTION](DATA_PROTECTION.md)) |
| -------------------------------------------------------- | -------------------------- | ------------------------------------------------- |
| Account credentials, refresh tokens, MFA secrets         | account takeover           | Restricted                                        |
| E-mail, phone, IP / device data                          | privacy, regulatory        | Confidential                                      |
| Private messages, private videos, verification documents | privacy, safety            | Restricted                                        |
| Staff accounts and the admin API                         | platform-wide control      | Restricted                                        |
| Signing / encryption keys and provider secrets           | breaks every other control | Restricted                                        |
| Audit trail                                              | accountability, forensics  | Internal (integrity-critical)                     |
| Availability of API / worker / storage                   | product                    | –                                                 |

## 2. Trust boundaries and actors

Internet ⇄ reverse proxy (Caddy, TLS) ⇄ API / admin ⇄ {PostgreSQL, Redis, object storage} ; API ⇄ video worker (internal
token) ; API ⇄ {SMTP, SMS, OIDC providers, ClamAV}. Actors: anonymous attacker, authenticated malicious user, user with a
stolen token/device, malicious or compromised staff member, compromised dependency or provider, network attacker.

## 3. Threats and mitigations

| #   | Threat (STRIDE)                                           | Mitigation                                                                                                                                                                                  | Evidence                                                                   | Residual risk                                                                                                     |
| --- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| T1  | **S** Credential stuffing / brute force on login          | Per-IP `auth` throttle (20/min), per identifier+IP and per-account failure lock-out, identical failures for unknown/known accounts, Argon2id, dummy hash for timing                         | `auth`, `token-lifecycle` (brute force / stuffing) e2e                     | Low: distributed attacks below the limits; account lock-out can be used to annoy a user (bounded by window)       |
| T2  | **S** Account enumeration                                 | Uniform login error, `forgot-password` 202 + async work, phone request accepted for foreign numbers, identical appeal/IDOR 404s                                                             | `token-lifecycle`, `phone-otp`, `verification-lifecycle` e2e               | Registration and `username-available` still reveal taken e-mail/username (UX trade-off; covered by throttles)     |
| T3  | **S** Stolen password                                     | TOTP MFA (replay-proof), recovery codes, new-device alert, password change/reset revokes sessions, staff MFA enforced in production                                                         | `mfa` e2e, `token-lifecycle` (suspicious sign-ins)                         | User opts out of MFA                                                                                              |
| T4  | **S** Social-login account takeover / pre-hijacking       | ID-token signature/iss/aud/exp/nonce checks, asymmetric algorithms only, link only on provider-verified e-mail, unverified local account neutralised (password destroyed, sessions revoked) | `oidc-token.verifier.spec`, `oauth` e2e (PRE-HIJACKING)                    | Provider compromise                                                                                               |
| T5  | **S/E** Forged or replayed tokens                         | HS256 pinned, iss/aud, `kid` rotation, short TTL, server-side session revocation, refresh rotation + reuse detection                                                                        | `access-token.service.spec`, `security`, `token-lifecycle` e2e             | Signing-key leak until rotated (runbook: INCIDENT_RESPONSE)                                                       |
| T6  | **T** Tampering with data in transit                      | TLS at the proxy + HSTS, signed (HMAC) media/upload URLs bound to key/type/size/expiry                                                                                                      | `uploads`, `security` e2e; Caddyfile                                       | TLS correctness is a deployment responsibility (checklist)                                                        |
| T7  | **T** Mass assignment / injection                         | Global whitelist `ValidationPipe` (`forbidNonWhitelisted`), Prisma parameterised queries (all raw SQL tagged templates), regex-DoS guard                                                    | `access-control` (mass assignment), `security` e2e                         | New raw SQL must be reviewed                                                                                      |
| T8  | **R** Staff deny actions / evidence tampering             | Append-only `AuditLog` + immutable `ModerationAction` written in the same transaction, retention 730 d, security events also counted in Prometheus                                          | `admin-permissions`, `moderation` e2e                                      | A DB superuser can alter rows; ship logs off-host (LOG_SHIPPING.md)                                               |
| T9  | **I** IDOR / cross-user data                              | Ownership checks in services, visibility builders in every query, 404 for foreign resources, membership checks on sockets                                                                   | `security` (IDOR matrix), `visibility`, `messaging`, `token-lifecycle` e2e | New endpoints need the same discipline (route inventory + review)                                                 |
| T10 | **I** Sensitive data at rest / in logs                    | AES-256-GCM field encryption (MFA secret, phone), hashes for tokens/codes, pino redaction, audit sanitiser, `Cache-Control: no-store`                                                       | `field-encryption.service.spec`, `mfa`, `phone-otp` e2e                    | Disk/DB-level encryption and backups are infrastructure (checklist)                                               |
| T11 | **I** Private media exposure                              | Private key prefixes only via short-lived signed URLs after authorization; verification evidence minimised after 30 d                                                                       | `uploads`, `verification-lifecycle` e2e                                    | Signed URL can be shared until it expires (minutes)                                                               |
| T12 | **D** Request flooding, large bodies, expensive endpoints | Redis-backed global/auth/sensitive/report throttles, body limit, pagination caps, upload size/type limits                                                                                   | `security` (rate limits, 413), `upload-security` e2e                       | Volumetric DDoS needs CDN/WAF upstream                                                                            |
| T13 | **D** Malicious uploads (malware, polyglots, parser bugs) | MIME allow-list + magic-byte check, size limits, ClamAV scan (fail closed), video processed in an isolated worker container (no network to DB), rejected uploads deleted                    | `upload-security` e2e, `clamav-scanner.spec`; compose hardening            | Zero-day in FFmpeg/ClamAV; videos are not AV-scanned (re-encoded in the worker instead)                           |
| T14 | **E** Privilege escalation through roles/verification     | Roles changed only by super admins; verification never changes role; rank checks; self-action blocked; separation of duty for appeals; staff MFA                                            | `access-control`, `admin-permissions`, `verification-lifecycle` e2e        | Compromised super admin                                                                                           |
| T15 | **E** Restricted/suspended users acting                   | `JwtAuthGuard` blocks non-allow-listed routes; read-only statuses refuse every non-safe method; sockets disconnected                                                                        | `restricted-accounts`, `access-control` e2e                                | –                                                                                                                 |
| T16 | **S/T** SMS pumping / OTP guessing                        | per-user resend cooldown and hourly cap, 5 attempts per code, 10 min expiry, keyed hash, sensitive throttle                                                                                 | `phone-otp` e2e                                                            | Per-account caps don't stop toll fraud across many accounts; add per-country limits/CAPTCHA with the SMS provider |
| T17 | **T** Supply chain                                        | Lockfile, `npm audit` (high) in CI, dependency review on PRs, Dependabot, CodeQL, scheduled Trivy scan, minimal runtime image                                                               | `.github/workflows/*`                                                      | Malicious-but-unflagged package                                                                                   |
| T18 | **I** Secret leakage in the repository                    | `scripts/check-secrets.sh` in CI, `.env*` git-ignored, production refuses dev/placeholder secrets                                                                                           | `env.schema.spec`, CI `security` job                                       | –                                                                                                                 |
| T19 | **T** SSRF                                                | The API never fetches user-supplied URLs; only fixed provider endpoints (OIDC discovery URL comes from operator configuration)                                                              | code review (see SECURITY_REVIEW)                                          | A future "fetch URL" feature needs an allow-list                                                                  |
| T20 | **R** Abuse by admins (insider)                           | Permission matrix, least-privilege SUPPORT role, rank rules, audit of every mutation, MFA, session revocation capability                                                                    | `access-control`, `mfa` e2e                                                | Collusion of two administrators                                                                                   |

## 4. Abuse cases specific to verification

| Abuse                                   | Control                                                                                                      |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Buying a badge / reviewer self-approval | reviewers cannot review their own request; appeals go to a different reviewer; audit + notices               |
| Verification used to gain admin rights  | verification sets `accountType` only; role untouched; admin routes stay `403` (tested)                       |
| Hoarding identity documents             | no identity-document category exists; uploaded evidence deleted after `VERIFICATION_EVIDENCE_RETENTION_DAYS` |
| Stale badges                            | approvals expire (`VERIFICATION_VALIDITY_DAYS`), the user is notified and can re-apply                       |

## 5. Out of scope / explicitly not mitigated here

Compromised devices (malware on the phone), physical access to servers, provider-side breaches (SMTP, SMS, Google/Apple),
volumetric DDoS, and social engineering of staff. Payments: the product has none (see
[DATA_PROTECTION §8](DATA_PROTECTION.md#8-payments)).

## 6. Review cadence

Update this document with every new externally reachable feature, new third-party integration or role change, and
re-review it at least twice a year together with [SECURITY_TEST_REPORT](SECURITY_TEST_REPORT.md).
