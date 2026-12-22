# Security testing report

Evidence for the claims in the other security documents. Everything below was executed in the authoring environment
(Windows, Node 24, PostgreSQL 18 and Redis 8 running locally, Flutter 3.41.9). CI runs the same commands on Linux with
Node 22; the GitHub Actions workflows themselves have **not** run remotely.

## 1. Results of the final run

| Suite                                                                     | Command                                                                             | Result                                                                                           |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| API unit tests                                                            | `npm test -w @nova/api`                                                             | **265 passed**, 25 suites                                                                        |
| API end-to-end (real PostgreSQL + Redis, migrations applied from scratch) | `npm run test:e2e -w @nova/api`                                                     | **449 passed**, 37 suites (was 352 / 30 before this workstream: +97 tests, +7 suites)            |
| Shared contracts                                                          | `node --test dist/__tests__/contracts.test.js`                                      | 2 passed                                                                                         |
| Admin dashboard                                                           | `npm test -w @nova/admin`                                                           | **257 passed**, 26 files; `typecheck` clean; production build succeeded (run by the admin agent) |
| Mobile                                                                    | `flutter analyze`, `flutter test -j 2`                                              | analyze: no issues; **470 passed**, 3 skipped (the pre-existing real-API smoke tests)            |
| Lint / types (API)                                                        | `npm run lint -w @nova/api`                                                         | clean (ESLint + `tsc --noEmit`)                                                                  |
| Migrations vs schema                                                      | `prisma migrate diff --from-config-datasource --to-schema …` after `migrate deploy` | no difference                                                                                    |
| OpenAPI snapshot                                                          | `npm run openapi:export` / `openapi:check`                                          | regenerated and consistent (180 paths, 208 operations)                                           |
| Env documentation                                                         | `node scripts/gen-env-docs.mjs --check`                                             | up to date (133 variables)                                                                       |
| Route inventory                                                           | `test/route-inventory.e2e-spec.ts`                                                  | passes with the reviewed snapshot (new routes recorded)                                          |

Not run / not green here (see §4): `@nova/storage` has two failing tests that are Windows path/permission artefacts in
untouched code (46 of 48 pass); `npm audit --omit=dev` reports the unrelated `mysql2` advisory (finding 16 in
`SECURITY_REVIEW.md`); Docker-based checks (compose boot, ClamAV container, role script) were not possible.

## 2. Coverage by requirement of the brief (section 11)

| Required test area                   | Where                                                                                                                                                                                                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication and token expiration  | `auth`, `token-lifecycle` (expired → `TOKEN_EXPIRED`, refresh still works), `access-token.service.spec` (expiry, issuer, audience, `alg:none`, HS512, tampering, missing claims, key rotation)                                                                            |
| Refresh rotation and reuse detection | `auth`, `token-lifecycle` (reuse kills the family and its access token, audit + metric `REFRESH_REUSE`)                                                                                                                                                                   |
| Revoked sessions                     | `token-lifecycle` (logout, logout-all, single device, deleted account), `mfa` (enabling MFA revokes others), `access-control` (`revoke-sessions`, role change)                                                                                                            |
| Unauthorized access                  | `token-lifecycle`, `mfa` (every MFA route 401), `phone-otp`, `upload-security`, `route-inventory`                                                                                                                                                                         |
| Privilege escalation                 | `access-control` (only SUPER_ADMIN changes roles; self-promotion; role change effective at once; mass assignment of role/status/accountType; verification never grants admin), `verification-lifecycle`                                                                   |
| IDOR / cross-user                    | `security` (existing matrix), `token-lifecycle` (foreign session id → 404), `verification-lifecycle` (foreign appeal → same 404 as unknown), `upload-security` (foreign upload)                                                                                           |
| Cross-tenant                         | not applicable — no tenants exist (`MULTI_TENANCY.md`); the matrix to write when they do is specified there                                                                                                                                                               |
| Malicious and invalid uploads        | `upload-security` (MIME allow-list, executables/HTML/SVG-with-script disguised as images, size 413/400, forged signed URL, infected file rejected + deleted, scanner outage → 503 fail closed), `clamav-scanner.spec` (INSTREAM protocol against a fake clamd), `uploads` |
| Rate limiting / brute force          | `token-lifecycle` (lock-out + audit, credential stuffing across identifiers → 429), `mfa` (code lock-out), `phone-otp` (cooldown, hourly cap, attempts), `security` (existing)                                                                                            |
| Input validation                     | `mfa`, `phone-otp`, `oauth` (malformed codes/numbers/tokens → 400), `access-control` (unknown fields → 400), existing validation specs                                                                                                                                    |
| Administrative boundaries            | `admin-permissions` (matrix on every admin route), `access-control` (SUPPORT least privilege, restrict rank rules), `mfa` (staff MFA), `permissions.guard.spec`                                                                                                           |

Feature-specific suites: `mfa`, `phone-otp`, `oauth`, `verification-lifecycle`, `access-control`, `token-lifecycle`,
`upload-security` (new e2e files); unit specs for TOTP (RFC 6238 vectors), field
encryption (tamper, AAD, rotation), env validation, OIDC verifier, access-token service, ClamAV scanner, permissions guard.

## 3. Properties verified, with the test that would fail if they broke

- A TOTP code works once per time step; a sniffed code cannot be replayed (`mfa`: "refuses a replayed one").
- A recovery code works once; regenerating invalidates the old set (`mfa`).
- Wrong second factors lock the account's MFA for the window even for the correct code (`mfa`).
- MFA secret, phone numbers and OTP codes are never stored in clear (`mfa`, `phone-otp`: database inspected).
- A phone number owned by another account cannot be claimed and the request is indistinguishable (`phone-otp`).
- Social login cannot take over an unverified pre-registered account (`oauth`: PRE-HIJACKING), refuses unverified provider e-mails, bad audience/issuer/key/nonce/`none` (`oauth`, `oidc-token.verifier.spec`).
- A token signed with a retired key works only while it is listed as previous (`token-lifecycle`, `access-token.service.spec`).
- A role change takes effect immediately and revokes sessions (`access-control`).
- Read-only states refuse every write but keep reads, appeals and logout (`access-control`, `restricted-accounts`).
- Verification expires, evidence is purged on schedule, a pending appeal keeps its evidence, appeals go to another reviewer (`verification-lifecycle`).
- Credentials/account responses are `no-store`; tokens are only stored hashed (`token-lifecycle`).
- New-device sign-ins raise an alert and a metric; known devices do not (`token-lifecycle`).

## 4. Known gaps and limits (honest list)

1. **Live external services were not exercised:** SMS delivery (Twilio adapter is unit-structured but never called live), Google/Apple/OIDC JWKS endpoints (tests use locally generated keys through the real verification code), SMTP.
2. **ClamAV container, compose changes, `02-app-role.sh` and `create-app-role.sh`** could not be run (no Docker in the authoring environment); `docker compose config` validation is part of CI. The scanner protocol is tested against a fake daemon, not the real `clamd`.
3. **Mobile social-login UI and native Google/Apple SDK integration** are not built (server side and mobile data layer are).
4. **Cross-tenant tests** do not exist because multi-tenancy is not implemented (by decision).
5. **No external penetration test, fuzzing campaign or load test** was performed; the threat model lists residual risks.
6. **Dependency advisory** (`mysql2` via the Prisma CLI) is open; production code does not use MySQL.
7. **CI workflows** (including the new weekly `security.yml`) were written but have not run on GitHub.
8. Browser-level E2E for the admin dashboard (MFA sign-in, `/account/security`) is covered by component/action tests only.
9. Local-environment note: the shared storage package tests fail on Windows (path/permission), unrelated to this work.

## 5. How to reproduce

```bash
docker compose up -d postgres redis          # or any PostgreSQL 16+ / Redis 7+ with the URLs of .env.example
npm ci
npm run build -w @nova/shared-contracts -w @nova/storage
npm test -w @nova/api                        # unit
npm run test:e2e -w @nova/api                # e2e (creates the schema from migrations)
npm test -w @nova/admin
(cd apps/mobile && flutter test)
```

The e2e database must be UTF-8 (`CREATE DATABASE nova_api_test ENCODING 'UTF8'`): Arabic category translations are part
of the existing suites.
