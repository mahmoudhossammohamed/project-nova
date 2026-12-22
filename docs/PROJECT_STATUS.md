# PROJECT_NOVA – Project Status

_Last updated: after Phase 4 (final audit). Detailed, evidence-based status: [`RELEASE_READINESS.md`](RELEASE_READINESS.md); findings: [`FINAL_TECHNICAL_AUDIT.md`](FINAL_TECHNICAL_AUDIT.md)._

## Environment facts (build machine)

- Node 26 / npm 11, Flutter 3.41.6 (Dart 3.11.4), PostgreSQL 16, Redis 7, FFmpeg 6.1, Docker 29.
- **No Android SDK / Xcode**: no APK/AAB/IPA was built, signed or submitted. No store publishing has happened.
- GitHub Actions workflows were written and linted (`actionlint`) but have **not** run remotely.
- Nothing was pushed to a remote; the repository is local (`/root/project-nova`, branch `main`).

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

## Scalability and data-engineering programme

Follow-up to Phase 4: data architecture, caching, events, feed resilience, analytics, load testing, reliability and
cost. Start at [`architecture/ROADMAP.md`](architecture/ROADMAP.md), which lists findings, what was done and the
prioritised next work.

| Area                                                       | Evidence                                                                                                                                                                                                               |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Load (mixed, hot-video, spike; 25–40 concurrent users)     | 0 server errors; p50/p95/p99 per operation in [`architecture/BENCHMARKS.md`](architecture/BENCHMARKS.md)                                                                                                               |
| Redis outage (failure injection)                           | Bootstrap, feeds, detail, likes, comments, views and events keep working; sign-in fails closed with 503 ([ADR 0008](decisions/0008-redis-degradation-policy.md))                                                       |
| Architecture docs                                          | [`DATA_ARCHITECTURE`](architecture/DATA_ARCHITECTURE.md), [`CACHING`](architecture/CACHING.md), [`RELIABILITY`](architecture/RELIABILITY.md), [`CAPACITY_AND_COST`](architecture/CAPACITY_AND_COST.md), ADRs 0008–0012 |
| Mobile (adaptive prefetch, batched events, not-interested) | Written with unit tests; **not run locally** because the build machine used for this programme had no Flutter SDK. The CI `mobile` job (`flutter analyze`, `flutter test`) validates it                                |

## What still needs humans or credentials

See `RELEASE_READINESS.md` §2 and §5: FCM credentials, SMTP, S3/CDN, domains/TLS, store accounts + signing + final application ids, brand name, legal texts, licence decision, GitHub secrets, first remote CI run.

## Open audit items (non-blocking)

F-06 CDN signing for restricted videos on S3, F-07 FCM wiring in app, F-08 Android release signing/app id placeholder, F-09 `minAppVersion` gate, F-10 in-app notice for suspended users, F-14 internal-token dev default drift. Details in the audit.

## Decisions & assumptions

See `ARCHITECTURE.md` and `decisions/`.
