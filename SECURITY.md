# Security Policy

## Supported versions

PROJECT_NOVA is pre-1.0. Security fixes are applied to `main` only.

## Reporting a vulnerability

**Do not open a public issue for security problems.** Report privately via GitHub
"Report a vulnerability" (Security → Advisories) on this repository, or by email to the address configured in
`SECURITY_CONTACT` (see `.env.example` / your deployment's security.txt). Please include:

- a description and the potential impact,
- reproduction steps or a proof of concept,
- affected component and version/commit.

We aim to acknowledge reports within 3 business days and to provide a remediation plan within 14 days.
Please allow us a reasonable time to fix the issue before public disclosure.

## Security principles

1. **Server-side authorisation for everything.** Client checks are UX only. Visibility (private accounts, blocks, moderation state) is enforced by the API policy layer on every read path.
2. **Least privilege.** Roles map to explicit permissions; admin actions are permission-checked and audit-logged. Moderators cannot read private message content.
3. **Credentials & sessions.** Argon2id password hashes; short-lived JWT access tokens (HS256 pinned, `iss`/`aud`/`kid` checked, documented key rotation); opaque refresh tokens stored hashed, rotated on every use with family-wide revocation on reuse; single-use hashed email/password-reset tokens; optional TOTP two-factor authentication (mandatory for staff in production), phone verification with one-time codes, OpenID Connect social login; brute-force lock-outs, new-device alerts and security-event metrics.
4. **Secrets only via environment/secret stores.** `.env*` files are git-ignored; `.env.example` holds placeholders only; production config validation refuses development defaults. Sensitive columns (MFA secrets, phone numbers) are encrypted with AES-256-GCM using rotatable keys.
5. **Defence in depth on input & output.** Whitelisting validation pipes, Prisma (parameterised) queries only, upload MIME/size/magic-byte validation plus ClamAV scanning, `Helmet`, strict CORS, rate limiting, constant-time secret comparison, `no-store` caching of account data, no sensitive data in logs (structured redaction).
6. **Media access control.** Private media (chat attachments, verification documents, non-public videos) is only reachable through short-lived signed URLs minted after an authorisation check.
7. **Privacy by design.** Account deletion is a real purge after a grace period; data export is available to users; personal data is minimised in logs and analytics.
8. **Supply chain.** Dependencies are pinned through lockfiles and reviewed (`npm audit`, `flutter pub outdated`, Dependabot); CI runs on every change.
9. **Automated moderation is advisory.** Rule/provider flags never take irreversible action alone; a human decision (with appeal path) is required.

## Hardening checklist for deployments

Start with [`docs/security/PRODUCTION_CHECKLIST.md`](docs/security/PRODUCTION_CHECKLIST.md). See also
`docs/DEPLOYMENT.md` (TLS termination, secret management, network policies, backups, monitoring) and
`docs/FINAL_TECHNICAL_AUDIT.md` for the latest review.

## Security documentation

| Document                                                                         | Content                                                           |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [`docs/security/README.md`](docs/security/README.md)                             | index and implementation status of every security requirement     |
| [`docs/architecture/AUTHENTICATION.md`](docs/architecture/AUTHENTICATION.md)     | authentication architecture (passwords, MFA, phone, social login) |
| [`docs/security/AUTHORIZATION_MATRIX.md`](docs/security/AUTHORIZATION_MATRIX.md) | roles, statuses, permissions, resource rules                      |
| [`docs/security/TOKEN_LIFECYCLE.md`](docs/security/TOKEN_LIFECYCLE.md)           | tokens, rotation, revocation, key rotation                        |
| [`docs/security/MULTI_TENANCY.md`](docs/security/MULTI_TENANCY.md)               | decision and isolation design for future workspaces               |
| [`docs/security/THREAT_MODEL.md`](docs/security/THREAT_MODEL.md)                 | assets, threats, mitigations, residual risk                       |
| [`docs/security/DATA_PROTECTION.md`](docs/security/DATA_PROTECTION.md)           | data classification, encryption, keys, retention, privacy rights  |
| [`docs/security/SECURITY_TEST_REPORT.md`](docs/security/SECURITY_TEST_REPORT.md) | what is tested, results, what is not                              |
| [`docs/security/INCIDENT_RESPONSE.md`](docs/security/INCIDENT_RESPONSE.md)       | detection, containment, playbooks                                 |
| [`docs/architecture/SECURITY_REVIEW.md`](docs/architecture/SECURITY_REVIEW.md)   | review findings and fixes                                         |
