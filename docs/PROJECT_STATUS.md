# PROJECT_NOVA – Project Status

_Last updated: foundation scaffold (Phase 0)._ This file is maintained after every phase; the honest
state of each area is tracked in `docs/RELEASE_READINESS.md` once it exists.

## Environment facts (build machine)
- Node 26 / npm 11, Flutter 3.41.6 (Dart 3.11.4) installed locally, PostgreSQL 16, Redis 7, FFmpeg 6.1, Docker 29.
- **No Android SDK / Xcode** on the build machine ⇒ APK/AAB/IPA builds cannot be produced or verified here.
- `storage.googleapis.com` is unreachable from the build machine (Flutter engine downloads) – Flutter SDK was sideloaded.

## Phase tracker
| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Repo scaffold, Prisma schema, API contract, shared contracts | ✅ done |
| 1 | Foundation: mobile core, API core + auth, admin shell, worker, infra, CI, docs | ⏳ in progress |
| 2 | Core video experience (feed, upload, processing, interactions) | ⬜ |
| 3 | Social network (profiles, projects, chat, notifications, search, stories, share, settings) | ⬜ |
| 4 | Admin, moderation, verification, analytics, hardening, deployment, store prep, audit | ⬜ |

## Decisions & assumptions
See `docs/ARCHITECTURE.md` and `docs/decisions/`.
