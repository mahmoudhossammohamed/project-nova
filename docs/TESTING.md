# Testing

## Test pyramid

| Layer                       | What it proves                                                                                                                                         | Where                                                                                                                       | Needs                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Unit                        | Pure logic, validators, services with mocked ports                                                                                                     | `services/api/src/**/*.spec.ts`, `packages/*`, `services/video-worker/src/__tests__`, `apps/admin/src/**/*.test.*`          | Node only (worker: FFmpeg) |
| Contract / snapshot         | OpenAPI document, route inventory and admin contract do not drift                                                                                      | `services/api/test/` (`route-inventory.e2e-spec.ts`, `admin-contract.e2e-spec.ts`), `npm run openapi:check`                 | Postgres + Redis           |
| Security                    | MFA, phone OTP, social login, token lifecycle, access control, verification workflow, upload hardening (see `docs/security/SECURITY_TEST_REPORT.md`)   | `services/api/test/{mfa,phone-otp,oauth,token-lifecycle,access-control,verification-lifecycle,upload-security}.e2e-spec.ts` | Postgres (UTF-8), Redis    |
| Integration / API e2e       | Whole Nest app over HTTP and Socket.IO against real PostgreSQL + Redis, per-feature suites (auth, videos, moderation, chat, stories, purge, metrics …) | `services/api/test/*.e2e-spec.ts`                                                                                           | Postgres, Redis            |
| Component / widget (mobile) | Screens, controllers, repositories with a fake HTTP adapter, a11y checks                                                                               | `apps/mobile/test/`                                                                                                         | Flutter SDK                |
| Smoke                       | Optional real-API check of the mobile client                                                                                                           | `apps/mobile/test/smoke`                                                                                                    | Running API                |
| Static                      | Formatting, lint, types, migrations, secrets, env docs                                                                                                 | `npm run format:check`, `lint`, `scripts/check-*`                                                                           | Node                       |

There is no browser end-to-end suite and no load-test suite in this repository (see [Known gaps](#known-gaps)).

## Prerequisites

```bash
scripts/dev-setup.sh                        # installs dependencies, starts postgres/redis/mailpit, migrates, seeds
# Worker tests need FFmpeg and ffprobe on PATH:   sudo apt-get install -y ffmpeg
```

API e2e tests use database `nova_api_test` and Redis DB 2 by default (`TEST_DATABASE_URL`, `TEST_REDIS_URL` override).
The database must already exist and its name must end in `_test`; the suite **drops its `public` schema** and applies all
migrations from scratch (`test/global-setup.js`), so the role needs to own it (and may create extensions).

## Commands

```bash
npm run build                               # all workspaces (the worker tests run against dist/)
npm test                                    # unit tests of every workspace that defines `test` (API unit, worker, storage, contracts, admin)

npm test -w @nova/api                       # API unit tests (jest)
npm run test:e2e -w @nova/api               # API e2e, runs in band against real PostgreSQL + Redis
npm run test:e2e -w @nova/api -- auth  # one suite
npm test -w @nova/video-worker              # worker (node:test; builds first, needs ffmpeg)
npm test -w @nova/storage                   # storage drivers (local filesystem + mocked S3)
npm run test:s3 -w @nova/storage            # optional: against a real S3-compatible server (MinIO via docker)
npm test -w @nova/shared-contracts
npm test -w @nova/admin                     # vitest (runs ensure:contracts first)

npm run openapi:check -w @nova/api          # committed OpenAPI snapshot matches the code
npm run prisma:migrate:verify -w @nova/api  # migrations apply from scratch and match schema.prisma

cd apps/mobile && tool/bootstrap.sh && dart format --set-exit-if-changed . && flutter analyze && flutter test

scripts/check-all.sh                        # everything above plus secret scan, npm audit, env-docs, compose config
scripts/check-all.sh --no-mobile --no-docker --no-e2e   # flags to skip slow/unavailable parts
```

`scripts/check-all.sh` is what CI runs, split into the jobs of `.github/workflows/ci.yml` (node, admin, mobile, docker,
security). If `DATABASE_URL` is exported it is used for the migration check and e2e; point it at a scratch database
(for example `postgresql://nova:nova@localhost:5432/nova_api_test`), never at data you care about.

## Counts (last measured run)

| Suite                    | Tests | Notes                                                                                                                                           |
| ------------------------ | ----: | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `@nova/shared-contracts` |     2 |                                                                                                                                                 |
| `@nova/storage`          |    48 | local driver + mocked S3                                                                                                                        |
| `@nova/api` unit         |   265 | 25 suites                                                                                                                                       |
| `@nova/video-worker`     |   107 | includes real FFmpeg transcodes of tiny fixtures (not re-run in the security workstream)                                                        |
| `@nova/admin`            |   257 | 26 files                                                                                                                                        |
| `@nova/api` e2e          |   449 | 37 suites, real PostgreSQL (UTF-8) + Redis; see `docs/security/SECURITY_TEST_REPORT.md`                                                         |
| `apps/mobile`            |   470 | `flutter test` (Flutter 3.41.9): 470 passed, 3 skipped (the real-API smoke suite; it also passes with `--dart-define=NOVA_SMOKE_API_URL=<api>`) |

JavaScript/TypeScript numbers come from actually running the commands above on Node 26 locally (CI uses Node 22).

## Writing tests

- API: prefer an e2e spec for anything that crosses HTTP, authorization or the database; unit-test pure logic and
  state machines. Use the helpers in `services/api/test/` (app factory, user/video factories) instead of ad-hoc setup.
  A new route must be added to the OpenAPI snapshot (`npm run openapi:export -w @nova/api`) and the route inventory.
- Worker: use `node:test` with fixtures generated by FFmpeg `lavfi` sources; keep files tiny.
- Admin: vitest + Testing Library; mock the BFF fetch layer.
- Mobile: mirror `lib/` under `test/`; use the harness in `test/support`. See
  [`development/MOBILE_DEVELOPMENT.md`](development/MOBILE_DEVELOPMENT.md).
- Never hit the network, real SMTP, FCM or S3 from automated tests.

## Known gaps

- `flutter build` (APK/AAB/IPA) and the store-release workflow have not been run in the delivery environment (no Android SDK / Xcode).
- No browser E2E for the admin dashboard, no mobile integration tests on devices, no load/performance suite beyond the
  `seed:demo` dataset for local query checks.
- GitHub Actions workflows were validated with `actionlint` and by running their commands locally, not on GitHub.
