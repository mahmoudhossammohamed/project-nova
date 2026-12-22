# 0008 – Security and identity architecture

**Context.** The platform had solid basics (Argon2id, rotating refresh tokens, RBAC, signed media). A security workstream required MFA, phone verification, social login, finer roles/statuses, verification governance, malware scanning, key rotation, monitoring and a documented threat model.
**Decisions.**

- **MFA:** TOTP (RFC 6238) implemented in-repo (no dependency), secret encrypted with AES-256-GCM, single-use time steps, hashed single-use recovery codes, failures share the login budget. The login stays one request (`mfaCode`/`recoveryCode` field; `401 MFA_REQUIRED` after a correct password) – no challenge token to protect. Staff MFA is enforced in `PermissionsGuard` and defaults to on in production.
- **Phone:** six-digit SMS codes behind an `SmsService` port (console adapter for dev/tests, Twilio adapter over REST); numbers stored encrypted + HMAC blind index; indistinguishable responses for numbers owned by someone else.
- **Social login:** OpenID Connect ID tokens verified with `jose` against provider JWKS (Google, Apple, one generic OIDC issuer); identity is `(provider, sub)`; strict linking rules incl. pre-hijacking defence. Native provider SDK UIs are a client task.
- **Statuses/roles:** add `PENDING_VERIFICATION`, `RESTRICTED` (read-only, enforced centrally in `JwtAuthGuard`) and role `SUPPORT`; creator/business are `AccountType`s granted by verification, never roles.
- **Data protection:** `FieldEncryptionService` (versioned keys, AAD purpose binding, rotation), JWT `kid` + verify-only previous secrets.
- **Monitoring:** `SecurityEventsService` = audit entry + Prometheus counter + warn log; suspicious-login detection; alert rules.
- **Uploads:** `MalwareScanner` port with a ClamAV (`clamd INSTREAM`) adapter that fails closed.
  **Consequences.** More configuration (keys, providers), all validated at boot and refused when unsafe in production. Everything above has automated tests (see `docs/security/SECURITY_TEST_REPORT.md`).
