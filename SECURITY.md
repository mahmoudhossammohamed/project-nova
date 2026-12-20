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
3. **Credentials & sessions.** Argon2id password hashes; short-lived JWT access tokens; opaque refresh tokens stored hashed, rotated on every use with family-wide revocation on reuse; single-use hashed email/password-reset tokens.
4. **Secrets only via environment/secret stores.** `.env*` files are git-ignored; `.env.example` holds placeholders only; production config validation refuses development defaults.
5. **Defence in depth on input & output.** Whitelisting validation pipes, Prisma (parameterised) queries only, upload MIME/size/magic-byte validation, `Helmet`, strict CORS, rate limiting, constant-time secret comparison, no sensitive data in logs (structured redaction).
6. **Media access control.** Private media (chat attachments, verification documents, non-public videos) is only reachable through short-lived signed URLs minted after an authorisation check.
7. **Privacy by design.** Account deletion is a real purge after a grace period; data export is available to users; personal data is minimised in logs and analytics.
8. **Supply chain.** Dependencies are pinned through lockfiles and reviewed (`npm audit`, `flutter pub outdated`, Dependabot); CI runs on every change.
9. **Automated moderation is advisory.** Rule/provider flags never take irreversible action alone; a human decision (with appeal path) is required.

## Hardening checklist for deployments

See `docs/DEPLOYMENT.md` (TLS termination, secret management, network policies, backups, monitoring) and `docs/FINAL_TECHNICAL_AUDIT.md` for the latest review.
