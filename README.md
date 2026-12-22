# PROJECT_NOVA

A general-purpose, video-first social platform: short videos, creator profiles and portfolios, discovery, stories,
direct messaging and a moderation back-office — as a self-hostable monorepo (API, video worker, admin dashboard and a
Flutter mobile app).

> `PROJECT_NOVA` is a placeholder codename; the product name is one setting (`APP_NAME`). The platform is intentionally
> **not niche**: anyone can publish short videos about anything, showcase skills and projects, follow people and chat.
> Nothing in the schema, categories, copy or ranking is tied to a particular audience or topic.

## Features

| Area            | Highlights                                                                                                                                                                                    |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts        | E-mail/password sign-up, verification and password reset, rotating refresh tokens with reuse detection, sessions list, account deletion with grace period and purge, blocks, private accounts |
| Video           | Direct-to-storage uploads, FFmpeg pipeline (probe, validate, trim, thumbnail, HLS + MP4 ladder), processing status, visibility (public / followers / private), categories and hashtags        |
| Feed & discover | Explicit baseline ranking (`RankingStrategy`), following feed, trending videos/hashtags, categories, popular creators and suggested users                                                     |
| Social          | Follow, like, bookmark, comments and replies, mentions, share links, user projects/portfolio, stories (24 h, flag-gated)                                                                      |
| Messaging       | Socket.IO real-time chat, persistence-first delivery, receipts, typing and presence, media messages                                                                                           |
| Notifications   | In-app inbox, real-time updates, FCM push (token registry and sender; needs your Firebase credentials)                                                                                        |
| Search          | Users, videos, hashtags, categories, projects (PostgreSQL trigram + unaccent)                                                                                                                 |
| Trust & safety  | Reports, one moderation case per target, advisory automated rules, human decisions, appeals, audit log, verification requests                                                                 |
| Admin           | Next.js dashboard: users, videos, comments, categories, moderation queue, rules, appeals, verification, analytics, settings                                                                   |
| Operations      | Health probes, Prometheus metrics, Grafana dashboard and alerts, CI/CD, hardened production compose, backup and restore drill                                                                 |

## Architecture

```
 Flutter app ──HTTPS/Socket.IO──▶ API (NestJS, /api/v1, /realtime) ──▶ PostgreSQL
 Admin (Next.js BFF) ──HTTPS────▶        │  ▲                    └──▶ Redis (cache, BullMQ, presence, rate limits)
 Object storage / CDN ◀─ signed URLs ────┤  │ internal callbacks
          ▲                              ▼  │
          └──────────────── video worker (FFmpeg, BullMQ)
```

Design notes: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and the decision records in [`docs/decisions`](docs/decisions).

## Tech stack

| Layer    | Technology                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------ |
| API      | Node.js 22+, TypeScript, NestJS, Prisma 7 (PostgreSQL 16), Redis, BullMQ, Socket.IO, pino, prom-client |
| Worker   | Node.js, BullMQ, FFmpeg/ffprobe, sharp                                                                 |
| Admin    | Next.js (App Router), React, Tailwind CSS, Vitest                                                      |
| Mobile   | Flutter 3.50 / Dart 3.14, Riverpod, GoRouter, Dio, Freezed                                             |
| Storage  | `@nova/storage`: local filesystem (dev, single node) or any S3-compatible store                        |
| Delivery | Docker, Docker Compose, Caddy, GitHub Actions, GHCR                                                    |

## Prerequisites

Node.js ≥ 22 and npm ≥ 10, Docker with Compose v2, Git, FFmpeg (worker and its tests); Flutter 3.50 stable for the mobile
app (Android SDK / Xcode only for native builds).

## Quick start

```bash
git clone <repo-url> project-nova && cd project-nova
scripts/dev-setup.sh                      # creates .env, installs dependencies, starts PostgreSQL/Redis/Mailpit, migrates, seeds
npm run start:dev -w @nova/api            # API         http://localhost:3000   (Swagger: /api/docs)
npm run dev -w @nova/video-worker         # worker      health on :3100
cp apps/admin/.env.example apps/admin/.env.local   # set ADMIN_SESSION_SECRET (≥ 32 chars)
npm run dev -w @nova/admin                # dashboard   http://localhost:3001
cd apps/mobile && tool/bootstrap.sh && flutter run --dart-define=API_BASE_URL=http://10.0.2.2:3000
```

Verification e-mails arrive in Mailpit (<http://localhost:8025>). Create a staff login with
`SEED_ADMIN_EMAIL=admin@nova.test SEED_ADMIN_PASSWORD='Admin-pass-123456' npm run prisma:seed -w @nova/api`.
Everything in containers instead: `docker compose up -d --build`.

### Configuration

Copy [`.env.example`](.env.example) (done by `dev-setup.sh`); development defaults are safe only on your machine.
Every variable — type, default, who uses it, whether it is secret — is listed in
[`docs/ENVIRONMENT_SETUP.md`](docs/ENVIRONMENT_SETUP.md). Production uses `.env.production.example` and refuses placeholder
or weak secrets.

## Tests and checks

```bash
npm test                                   # unit tests of all Node workspaces
npm run test:e2e -w @nova/api              # API e2e (real PostgreSQL + Redis; see docs/TESTING.md)
cd apps/mobile && flutter test             # mobile
scripts/check-all.sh                       # everything CI runs (--no-mobile --no-docker --no-e2e to skip parts)
```

Last measured: 2 + 48 + 182 + 107 + 207 unit tests (contracts, storage, API, worker, admin) and 351 API e2e tests passed;
the mobile suite (≈ 370 tests) was not executed in the environment that produced this README. Details:
[`docs/TESTING.md`](docs/TESTING.md).

## Project structure

```
apps/mobile            Flutter client (Android, iOS)
apps/admin             Next.js moderation / administration dashboard
services/api           NestJS API, Prisma schema + migrations, OpenAPI export
services/video-worker  FFmpeg processing worker
packages/shared-contracts   error codes, permissions, queue/socket contracts, OpenAPI snapshot
packages/storage       storage abstraction (local, S3)
infrastructure/        deployment (Caddy, backup/restore, S3/CDN), monitoring (Prometheus, Grafana), docker init
docs/                  documentation (index below)
scripts/               dev-setup, check-all, secret scan, env docs generator
.github/               CI, CodeQL, release, mobile-release, Dependabot
docker-compose.yml     development stack          docker-compose.prod.yml   production stack
```

## Documentation

| Topic                             | Document                                                                                                                                                                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture and decisions        | [`ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`decisions/`](docs/decisions)                                                                                                                                   |
| API overview, contract, WebSocket | [`API.md`](docs/API.md), [`api/API_CONTRACT.md`](docs/api/API_CONTRACT.md), [`api/WEBSOCKET.md`](docs/api/WEBSOCKET.md), OpenAPI `packages/shared-contracts/openapi.json`                                   |
| Database                          | [`DATABASE.md`](docs/DATABASE.md), [`architecture/DATABASE.md`](docs/architecture/DATABASE.md)                                                                                                              |
| Environment variables             | [`ENVIRONMENT_SETUP.md`](docs/ENVIRONMENT_SETUP.md)                                                                                                                                                         |
| Developing and troubleshooting    | [`development/DEVELOPMENT_WORKFLOW.md`](docs/development/DEVELOPMENT_WORKFLOW.md), [`CODING_CONVENTIONS`](docs/development/CODING_CONVENTIONS.md), [`BRANCH_STRATEGY`](docs/development/BRANCH_STRATEGY.md) |
| Testing                           | [`TESTING.md`](docs/TESTING.md)                                                                                                                                                                             |
| Deployment, backups, monitoring   | [`DEPLOYMENT.md`](docs/DEPLOYMENT.md), [`infrastructure/deployment`](infrastructure/deployment), [`infrastructure/monitoring`](infrastructure/monitoring)                                                   |
| Mobile app and store release      | [`apps/mobile/README.md`](apps/mobile/README.md), [`STORE_RELEASE.md`](docs/STORE_RELEASE.md)                                                                                                               |
| Subsystem deep dives              | [`docs/architecture/`](docs/architecture): authentication, video pipeline, feed ranking, moderation, privacy, search, notifications, analytics, performance, security review                                |
| Project status                    | [`PROJECT_STATUS.md`](docs/PROJECT_STATUS.md)                                                                                                                                                               |
| Security policy / contributing    | [`SECURITY.md`](SECURITY.md), [`CONTRIBUTING.md`](CONTRIBUTING.md)                                                                                                                                          |

## Status and limitations

Be aware of these before relying on the project (see [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md) for the current
state):

- **Mobile store builds were never produced.** No Android SDK, Xcode, signing keys or store accounts were available;
  `mobile-release.yml` and `docs/STORE_RELEASE.md` are unexecuted. Identity values (`com.example.nova`, example URLs) must be
  replaced.
- **GitHub Actions workflows were never run on GitHub**; they were linted and their commands executed locally.
- **Local storage is single-node.** Use S3-compatible storage (and a CDN) for anything beyond one host; S3/CDN policies in
  `infrastructure/deployment/object-storage` are examples that were not exercised against real providers.
- **Moderation automation is keyword/regex only**; there is no ML/media classifier (the provider interfaces exist).
  Feed ranking is an explicit baseline, not a recommender.
- **Push notifications and SMTP** need your Firebase and mail credentials; delivery was not tested against real services.
- No browser end-to-end tests, load tests or Kubernetes manifests. Single-host Docker Compose is the reference
  deployment; scale-out notes are in `docs/DEPLOYMENT.md`.
- Third-party container images are tagged, not digest-pinned, until you pin them.

## Licence

[MIT](LICENSE). Fonts bundled in the mobile app are under the SIL OFL (licence files included). Review third-party
licences of dependencies before distributing a product built on this code.
