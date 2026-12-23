# PROJECT_NOVA – Project Status

_Last updated: mobile instant start and instant feed, December 2026. Detailed, evidence-based status: [`RELEASE_READINESS.md`](RELEASE_READINESS.md); findings: [`FINAL_TECHNICAL_AUDIT.md`](FINAL_TECHNICAL_AUDIT.md)._

## Instant start and instant feed

A returning user sees the app at once: the profile and first For You page are saved per account (cache directory, no tokens or signed links) and `GET /me` confirms the session in the background; revoked, suspended and banned sessions sign out or block as before. The saved feed (24 h) is refreshed without moving the video being watched, and failed or missing links are fetched again. App start → first screen and swipe → first frame are timed (`[perf]` lines in debug/profile builds). Details: [mobile guide](development/MOBILE_DEVELOPMENT.md#saved-data-and-instant-start). Local run (Windows, Flutter 3.50.4): format and analyze clean, 589 tests pass (+3 skipped smoke tests). iOS not verified.

## Data platform merge and hardening

The scalability and data-engineering branch (see its section below) was merged with `main` (Flutter 3.50 / Riverpod 3 and the security & identity work), then:

- `security.yml` pins `trivy-action` to the v0.35.0 commit (older tags were compromised, GHSA-69fq-xp46-6x23).
- The events migration is now `20261223000000`, so it runs after `security_identity`.
- `POST /events` has its own rate limit (`THROTTLE_EVENTS_*`) and a 64 kB body limit.
- Without Redis, and just after it returns, revoked sessions are checked in PostgreSQL; login, MFA and e-mail-code checks answer 503.
- Events queued before an account purge are stored without that account's id.
- "Not interested" in the app no longer touches a disposed provider.

Latest local runs (Windows, Node 22, Flutter 3.50.4, PostgreSQL 18, Redis 8): API unit 321, API e2e 472 (39 suites), admin 257, Flutter 507 (+3 skipped smoke tests), lint clean. Worker (103/108) and storage (46/48) failures on this machine are Windows path and file-lock differences; CI runs them on Linux.

Follow-up: ADR numbers 0008 and 0009 are each used twice after the merge.

## Mobile polish workstream

Images are cached on disk (100 MB, cleared on sign-out) and decoded at display size; the feed keeps the poster until the first frame; content-shaped skeletons replace full-screen spinners; press feedback, haptics, double-tap to like, one motion scale with a grid-to-viewer cover flight, small-phone / large-text fixes, clearer empty and error states, and narrower rebuilds. Latest mobile run: analyze clean, 545 tests pass (+3 skipped smoke tests). No speed measurements were taken, and nothing was run on a physical device.

## Security & identity workstream

MFA enrollment and phone verification require a verified inbox. Password reset and verified OAuth claims (including concurrent registration) remove untrusted factors and pending email changes, without stripping verified accounts of MFA. Passwordless accounts without MFA must confirm email changes and deletion with a single-use code sent to the current address.

Implemented and tested: TOTP MFA (staff-enforced in production), phone OTP verification, OpenID Connect social login (server side), account states `PENDING_VERIFICATION` / `RESTRICTED`, `SUPPORT` role, verification levels with expiry/appeals/evidence retention, field encryption + JWT key rotation, ClamAV upload scanning, security events/metrics/alerts, least-privilege DB role scripts, session revocation endpoint, admin dashboard + mobile adaptations. Multi-tenancy was evaluated and deliberately **not** implemented (design in `docs/security/MULTI_TENANCY.md`). Start at [`security/README.md`](security/README.md); test evidence: [`security/SECURITY_TEST_REPORT.md`](security/SECURITY_TEST_REPORT.md).

Latest runs: API unit 265, API e2e 449 (37 suites), admin 257, Flutter 470 (+3 skipped smoke tests), API lint clean. Open items: `mysql2` advisory via the Prisma CLI (unused, finding 16), SMS/OIDC/ClamAV/compose changes not exercised against live services or Docker, mobile social-login UI, first remote CI run (including the new weekly `security.yml`).

## Environment facts (build machine)

- Node 22 in CI and in all Docker images (`engines: >=22`), Flutter 3.50 (Dart 3.14) in CI, PostgreSQL 16, Redis 8, FFmpeg 6.1, Docker 29.
- Android builds need Gradle 9.5, AGP 9.3.1 and Kotlin 2.4.20 (set by the Flutter 3.50 upgrade, #25).
- **No Android SDK / Xcode on the original build machine**: no APK/AAB/IPA was signed or submitted. No store publishing has happened. CI runs `flutter analyze`, `flutter test` and `flutter build bundle`. A debug APK (`flutter build apk --debug`) was built in a one-off verification run for the Flutter 3.50 upgrade. iOS is not built.
- The repository is on GitHub (`mahmoudhossammohamed/project-nova`). The `ci` and `codeql` workflows run on every PR and on pushes to `main`.

## Phase tracker

| Phase | Scope                                                                                                        | Status                                                |
| ----- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| 1     | Foundation: monorepo, Flutter core + design system + auth, NestJS core, admin shell, worker, infra, CI, docs | ✅ done                                               |
| 2     | Core video experience: feed, upload/trim/cover/drafts, FFmpeg HLS pipeline, interactions, categories, search | ✅ done (playback/camera unverified on a device)      |
| 3     | Social network: profiles, projects, follow/private, Socket.IO chat, notifications, stories, share, settings  | ✅ done (FCM delivery unverified without credentials) |
| 4     | Admin, moderation, verification, analytics, hardening, deployment, store prep, audit                         | ✅ done (store builds/submission need human steps)    |

## Verified evidence (latest runs)

| Check                           | Result                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------- |
| API unit tests                  | 234 pass (after the scalability programme; was 182)                                               |
| API e2e (real Postgres + Redis) | 352 pass (3 consecutive full runs green after integration fixes)                                  |
| Worker (real FFmpeg + Redis)    | 107 pass                                                                                          |
| Storage                         | 48 pass + S3 integration against SeaweedFS                                                        |
| Admin                           | 208 tests pass; production build OK; live smoke: 22 pages, 171 API calls                          |
| Flutter                         | analyze 0 issues; 406 tests pass (3 real-API smoke tests gated, pass against a live API)          |
| Contract conformance            | mobile requests validated against `openapi.json`; admin zod schemas verified against the live API |
| Migrations                      | baseline applies to a fresh DB; diff vs schema is empty                                           |
| Dependencies                    | `npm audit --omit=dev`: 0 vulnerabilities                                                         |
| Secrets                         | `scripts/check-secrets.sh` clean; none in git history                                             |
| Docker                          | api/worker/admin images build; dev and prod compose boot healthy; restore drill passed            |
| Remote CI                       | `ci` and `codeql` green on `main` (see the GitHub Actions tab for the latest run)                 |

## CI baseline and dependency upgrades (December 2026)

Root causes fixed on `main` before any Dependabot PR was merged:

| Root cause                                                                                                                                                          | Fix                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Lint ran before the workspace build, so typed lint couldn't resolve `@nova/*` packages                                                                              | Build before lint (#19)                                                            |
| CodeQL SARIF upload and `dependency-review-action` need GitHub Advanced Security / the dependency graph, which this repo doesn't have                               | Gated CodeQL upload + `scripts/codeql-gate.mjs`; OSV-Scanner diff job (#19)        |
| Repo became public while the dependency graph was disabled, so `dependency-review` ran and failed                                                                   | Run it only when `vars.GHAS_ENABLED == 'true'`; OSV-Scanner still covers PRs (#22) |
| `npm audit` flagged mysql2 (GHSA-f763-mv98-7rv9)                                                                                                                    | Override to `^3.25.0` (#19)                                                        |
| Latent test failures: contracts `node --test` directory argument, Jest ESM handling for NestJS 12, e2e out-of-memory                                                | Fixed in #19                                                                       |
| CodeQL findings on PRs and on `main`                                                                                                                                | Code fixes; remaining false positives dismissed with reasons (#19, #20, #21)       |
| Flaky e2e query-count test: `JwtAuthGuard` records activity without awaiting it, so the first request's writes could land in the measured window                    | Settle `ActivityTracker.touch()` before measuring (#24)                            |
| Flutter Dependabot PRs need Flutter 3.50 / Dart 3.14 (`material_ui` split, Riverpod 3 API changes, Gradle 9.5 / AGP 9.3.1 / Kotlin 2.4.20)                          | One combined upgrade with code migration and `ref.mounted` guards (#25)            |
| e2e `resetDb()` TRUNCATE deadlocked (40P01) with in-flight background writes from the previous test; the FFmpeg `apt-get` step sometimes hung until the job timeout | Retry the reset only on 40P01; bound and retry each apt attempt (#35)              |
| Temporary verification branch (#23) was merged and left `verify-flutter.yml` plus analyzer excludes on `main`                                                       | Removed (#27)                                                                      |

Dependency upgrade outcome:

- Merged: GitHub Actions bumps (setup-node 7, login 4, metadata 6, upload-artifact 7, codeql-action 4, dependency-review 5, setup-buildx 4, checkout 7, setup-java 6, build-push 7; #1, #3, #5, #7, #10, #28–#32), the grouped pub minor/patch update (#33), postcss, caddy 2.11, prometheus 3.17, grafana 13, redis 8 (CI service image too), ioredis 6 (`protocol: 2` keeps RESP2 behaviour for BullMQ, the Socket.IO adapter and rate limiting), and the Flutter majors (go_router 18, flutter_riverpod 3, freezed 4, plus intl and video_player) via #25.
- Not merged, by design: **PostgreSQL 16 → 19** (#2). A new major can't read the existing `nova_postgres` data volume. The upgrade needs a planned `pg_dumpall` → fresh 19 volume → restore → Prisma migrations + e2e → cutover in a maintenance window, keeping the old volume for rollback. **`@types/node` 26** (#11): must match the Node major we run (22). Bump it together with CI, Dockerfiles and `engines`.
- `.github/dependabot.yml`: weekly schedule, minor/patch updates grouped per ecosystem, at most 5 open PRs per ecosystem, majors for `postgres` and `@types/node` ignored (#26).

## Scalability and data-engineering programme

Follow-up to Phase 4: data architecture, caching, events, feed resilience, analytics, load testing, reliability and
cost. Start at [`architecture/ROADMAP.md`](architecture/ROADMAP.md), which lists findings, what was done and the
prioritised next work.

| Area                                                       | Evidence                                                                                                                                                                                                               |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Load (mixed, hot-video, spike; 25–40 concurrent users)     | 0 server errors; p50/p95/p99 per operation in [`architecture/BENCHMARKS.md`](architecture/BENCHMARKS.md)                                                                                                               |
| Redis outage (failure injection)                           | Bootstrap, feeds, detail, likes, comments, views and events keep working; sign-in, MFA and e-mail codes fail closed with 503 ([ADR 0008](decisions/0008-redis-degradation-policy.md))                                  |
| Architecture docs                                          | [`DATA_ARCHITECTURE`](architecture/DATA_ARCHITECTURE.md), [`CACHING`](architecture/CACHING.md), [`RELIABILITY`](architecture/RELIABILITY.md), [`CAPACITY_AND_COST`](architecture/CAPACITY_AND_COST.md), ADRs 0008–0012 |
| Mobile (adaptive prefetch, batched events, not-interested) | Written with unit tests; analyzed and tested with Flutter 3.50.4 after the merge with `main`                                                                                                                           |

## What still needs humans or credentials

See `RELEASE_READINESS.md` §2 and §5: FCM credentials, SMTP, S3/CDN, domains/TLS, store accounts + signing + final application ids, brand name, legal texts, licence decision, GitHub secrets.

Also from the CI pass:

- Enable the dependency graph (Settings → Code security) and set the repository variable `GHAS_ENABLED=true` if you want GitHub's dependency review in addition to OSV-Scanner.
- Review the CodeQL alerts dismissed as false positives.
- Plan the PostgreSQL 19 dump/restore (above).
- Local development now needs Flutter 3.50+. Verify the iOS build on a Mac.

## Open audit items (non-blocking)

F-06 CDN signing for restricted videos on S3, F-07 FCM wiring in app, F-08 Android release signing/app id placeholder, F-09 `minAppVersion` gate, F-10 in-app notice for suspended users, F-14 internal-token dev default drift. Details in the audit.

## Decisions & assumptions

See `ARCHITECTURE.md` and `decisions/`.
