# Data classification and protection policy

## 1. Classification

| Class            | Definition                                                  | Examples in PROJECT_NOVA                                                                                                                                                                                           | Required handling                                                                                                            |
| ---------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| **Public**       | intended for anyone                                         | public videos, public profiles, categories, hashtags                                                                                                                                                               | integrity only; served via CDN/API                                                                                           |
| **Internal**     | operational, no personal content                            | metrics, queue stats, feature flags, audit rows without personal data                                                                                                                                              | authenticated access; not public                                                                                             |
| **Confidential** | personal data whose disclosure harms a person               | e-mail, phone (masked in UI), IP address, device name, user agent, settings, follower graph of private accounts, analytics                                                                                         | encrypted in transit; access by owner or permissioned staff; minimised in logs; export/deletion on request                   |
| **Restricted**   | disclosure enables takeover, serious harm or legal exposure | password hashes, refresh/one-time token hashes, MFA secrets & recovery hashes, phone numbers (ciphertext), private messages, private videos, verification documents, JWT/encryption/signing keys, provider secrets | encrypted at rest (field-level where listed), never logged, never returned after creation, strict access, shortest retention |

## 2. Data inventory

| Data                                        | Class        | Storage form                                                                 | Who can read                                                 | Retention / deletion                                                                                                                           |
| ------------------------------------------- | ------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Password                                    | Restricted   | Argon2id hash (`19 MiB, t=2, p=1` minimum in production)                     | nobody (verify only)                                         | until changed; purged with the account                                                                                                         |
| Access token                                | Restricted   | not stored                                                                   | holder                                                       | 15 min                                                                                                                                         |
| Refresh token                               | Restricted   | SHA-256 digest, family id, IP, user agent, device name                       | owner (own sessions list, without the token)                 | ≤ 30 d + 1 d; revoked rows pruned after expiry                                                                                                 |
| E-mail / reset / change tokens              | Restricted   | SHA-256 digest                                                               | nobody                                                       | ≤ 24 h + 1 d                                                                                                                                   |
| Phone number                                | Restricted   | AES-256-GCM ciphertext + HMAC blind index; masked (`+20********67`) in views | owner (masked), nobody else                                  | until removed by the user; purged with the account; **never** exported in clear                                                                |
| Phone one-time code                         | Restricted   | keyed HMAC of the code, attempts counter                                     | nobody                                                       | ≤ 10 min + 1 d                                                                                                                                 |
| MFA secret                                  | Restricted   | AES-256-GCM ciphertext (AAD `mfa-secret`)                                    | nobody (server verifies)                                     | until MFA disabled / account purged                                                                                                            |
| MFA recovery codes                          | Restricted   | SHA-256 digest                                                               | nobody                                                       | until used / regenerated                                                                                                                       |
| Social identity (`provider`, `sub`, e-mail) | Confidential | plain columns                                                                | owner (provider list in export), no staff view               | until the account is purged                                                                                                                    |
| E-mail address                              | Confidential | plain column (needed for login/lookup)                                       | owner; staff with `users:read`                               | purged with the account                                                                                                                        |
| IP / user agent                             | Confidential | refresh-token rows, audit log                                                | owner (own sessions); staff with `audit:read`                | sessions ≤ 31 d; audit `AUDIT_LOG_RETENTION_DAYS` (730)                                                                                        |
| Audit and security events                   | Internal     | `audit_logs` (secrets removed by the sanitiser), Prometheus counters         | staff with `audit:read`                                      | 730 d configurable (`0` = forever)                                                                                                             |
| Private messages / private videos           | Restricted   | DB rows / object storage, signed URLs only                                   | participants / owner; moderators cannot read message content | until deleted by the user; purged with the account                                                                                             |
| Verification evidence (documents)           | Restricted   | private objects `verification/<userId>/…`, signed URLs for reviewers         | reviewers with `verification:review`                         | deleted `VERIFICATION_EVIDENCE_RETENTION_DAYS` (30) after the decision (rejected: after the appeal window); decision, reviewer and reason stay |
| Backups                                     | Restricted   | `pg_dump` custom format, mode 600, copied off-host                           | operators                                                    | `BACKUP_RETENTION_DAYS` (14, min 3 kept); deleted data disappears from backups on expiry                                                       |

Identity documents are **not collected**: no verification category asks for an ID; only supporting evidence (e.g. links,
screenshots) is accepted, and only when the applicant chooses to upload it. If legally supported identity verification
is introduced later it must reuse the evidence pipeline above and a data-protection impact assessment first.

## 3. Encryption

**In transit.** All production traffic terminates TLS at Caddy (automatic certificates, HSTS with preload, TLS ≥ 1.2); the
API trusts exactly one proxy hop (`TRUST_PROXY=1`); PostgreSQL and Redis live on an internal Docker network and Redis requires
a password. SMTP uses STARTTLS/TLS (`SMTP_SECURE`). The mobile app must be configured with an `https://` `API_BASE_URL` in release builds (checklist).

**At rest – application level (implemented).** `FieldEncryptionService` (`services/api/src/common/crypto`):
AES-256-GCM, 96-bit random IV per value, format `enc1:<keyId>:<iv>:<ciphertext||tag>`, the _purpose_ is authenticated as
AAD (a phone ciphertext cannot be replayed into the MFA column). Applied to MFA secrets and phone numbers. Equality lookups
use `blindIndex()` = HMAC-SHA-256 with `DATA_BLIND_INDEX_KEY` (keyed, purpose-separated). Tokens, one-time codes and recovery
codes are stored as digests, not ciphertext.

**At rest – platform level (deployment).** PostgreSQL volume, object storage buckets and backups must sit on encrypted
storage (cloud-provider disk/bucket encryption, or LUKS on a self-hosted host). This is a **deployment requirement**
(listed in the [production checklist](PRODUCTION_CHECKLIST.md)); the repository cannot enforce it.

## 4. Key management and rotation

| Key                      | Purpose                                     | Where               | Rotation                                                                                                                                                                                                  |
| ------------------------ | ------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `JWT_ACCESS_SECRET`      | sign access tokens                          | secret store → env  | zero-downtime with `JWT_ACCESS_SECRET_PREVIOUS`, see [TOKEN_LIFECYCLE](TOKEN_LIFECYCLE.md); ≥ yearly and after any suspicion                                                                              |
| `DATA_ENCRYPTION_KEYS`   | field encryption (`<id>:<base64 32 bytes>`) | secret store → env  | **prepend** a new key (`k2:…,k1:…`): new writes use `k2`, old rows stay readable. Re-encrypt old rows with `FieldEncryptionService.rotate()` (batch job/script reading `needsRotation()`), then drop `k1` |
| `DATA_BLIND_INDEX_KEY`   | HMAC for phone uniqueness                   | secret store → env  | changing it invalidates every stored `phoneHash`: rotate only with a re-index migration (decrypt → recompute) in one deployment                                                                           |
| `MEDIA_SIGNING_SECRET`   | signed media/upload URLs                    | secret store → env  | any time; outstanding URLs (minutes) stop working                                                                                                                                                         |
| `INTERNAL_API_TOKEN`     | worker → API callbacks                      | env of API + worker | change both together                                                                                                                                                                                      |
| `ADMIN_SESSION_SECRET`   | admin dashboard session cookies             | env of admin        | any time; staff sign in again                                                                                                                                                                             |
| SMTP / Twilio / S3 / FCM | provider credentials                        | secret store → env  | per provider policy; least-privilege credentials                                                                                                                                                          |

Rules: keys are never committed (`.env*` ignored, CI secret scan, production refuses placeholders/short secrets/dev
defaults), never logged, never put in images; the development fallbacks (`dev-only-…`) are refused in production
(`env.schema.ts`). Use a secret manager (cloud KMS/Vault/Docker secrets) as the source of the environment; envelope
encryption by a KMS is a possible upgrade for `DATA_ENCRYPTION_KEYS` without code changes to callers.

## 5. Database least privilege

The production stack supports **two** database roles: the owner role (`POSTGRES_USER`, DDL; used only by the one-shot
`migrate` service) and a runtime role (`APP_DB_USER`) with `SELECT/INSERT/UPDATE/DELETE` on the application schema and
sequence usage only — no DDL, `CREATEDB`, `CREATEROLE`, `SUPERUSER` or `BYPASSRLS`. It is created by
`infrastructure/docker/postgres/init/02-app-role.sh` on the first start of a fresh volume, or on an existing database with
`infrastructure/deployment/create-app-role.sh` (idempotent); `docker-compose.prod.yml` points the API's `DATABASE_URL` at it
when `APP_DB_USER`/`APP_DB_PASSWORD` are set (the example env file sets them; leaving them empty falls back to the owner
role, which the checklist marks as not acceptable for production). _Verification status:_ the SQL is plain
`CREATE ROLE`/`GRANT`/`ALTER DEFAULT PRIVILEGES`; it has **not** been executed against the compose stack in this
repository's CI because Docker was unavailable in the authoring environment — run the restore drill and a smoke test
after enabling it. The e2e/test database is separate and refuses non-`_test` names. Redis holds only ephemeral data
(throttles, caches, session revocation markers, queues) and requires a password.

## 6. Backup and restore

`infrastructure/deployment/backup-postgres.sh` (daily, mode 600, sha256, 14-day retention, off-host copy hook) and the
monthly `restore-drill.sh` (restores the newest dump into a scratch database and verifies row counts) are documented in
[`docs/DEPLOYMENT.md`](../DEPLOYMENT.md#backups-and-restore). Backups are Restricted data: encrypt them off-host
(`age`/`restic`/bucket SSE), keep the encryption key separate from the backup, and test restores. After restoring a
backup, re-apply deletions that happened since (account purges are logged; re-run the purge job).

## 7. Privacy controls

| Right / control         | Implementation                                                                                                                                                                                            |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Access / portability    | `GET /me/data-export` (bounded JSON; includes a `security` block: phone verified + masked, MFA, linked providers, session count)                                                                          |
| Rectification           | profile, e-mail (token to the new address), username endpoints                                                                                                                                            |
| Erasure                 | `POST /me/delete` → 14-day grace period → irreversible purge (`AccountPurgeService`: rows cascade, storage prefixes deleted); social-only accounts re-authenticate with an MFA code instead of a password |
| Restriction / objection | private accounts, blocks, notification and analytics opt-outs (`analyticsOptIn`)                                                                                                                          |
| Minimisation            | no identity documents; evidence deleted after 30 d; tokens/codes hashed; logs redacted; analytics opt-in                                                                                                  |
| Retention               | table in §2; enforced by the maintenance tasks (`PruneExpiredTokensTask`, `ExpireVerificationsTask`, `PurgeVerificationEvidenceTask`, orphan-upload cleanup, account purge)                               |
| Breach handling         | [INCIDENT_RESPONSE](INCIDENT_RESPONSE.md) (72-hour regulator notice where GDPR applies)                                                                                                                   |

Legal texts (privacy policy, terms, DPA with processors such as the SMS and mail providers) are supplied by the
operator (`PRIVACY_POLICY_URL`, `TERMS_OF_SERVICE_URL`); they are an external dependency of this repository.

## 8. Payments

The product has **no payment, subscription or monetisation feature** and stores no card data. If one is introduced it must:
use a PCI-compliant provider with hosted fields/checkout (never handle PAN/CVV; store only provider customer/payment
references), verify webhook signatures and timestamps (replay window), make every financial operation idempotent
(provider idempotency keys + a unique constraint on the provider event id), process each webhook event once, and add
audit events and tests for duplicate and replayed events. Do not build custom card tokenisation. This is documented here
so the requirement exists before the first line of payment code is written; nothing in this section is implemented.
