# @nova/api

PROJECT_NOVA backend: NestJS 12 · TypeScript (strict) · Prisma 7 · PostgreSQL 16 · Redis 7 · BullMQ.
The binding HTTP contract is `docs/api/API_CONTRACT.md`; the live OpenAPI document is served at
`/api/docs-json` (Swagger UI at `/api/docs`) and exported to `packages/shared-contracts/openapi.json`.

More documentation:

- `docs/development/API_DEVELOPMENT.md` – how to write modules (conventions, building blocks, tests)
- `docs/architecture/AUTHENTICATION.md` – tokens, sessions, guards, restricted accounts
- `docs/architecture/DATABASE.md` – ids, counters, pagination, indexes, deletion
- `docs/architecture/PRIVACY_AND_VISIBILITY.md` – who may see what

## Quick start

Prerequisites: Node.js ≥ 22 (developed on 26), PostgreSQL 16, Redis 7 (or `docker compose up postgres redis`
from the repository root).

```bash
# from the repository root
npm install
cp .env.example .env                      # then adjust; the API also works with no .env in development

createdb nova_api_dev                     # or create it with your tool of choice
npm run prisma:migrate:deploy -w @nova/api  # applies prisma/migrations to DATABASE_URL
npm run prisma:seed  -w @nova/api         # categories, default settings, optional SUPER_ADMIN
npm run start:dev    -w @nova/api         # tsc --watch + node --watch on dist/
```

Without any configuration the API uses `postgresql://nova:nova@localhost:5432/nova_api_dev`,
`redis://localhost:6379/1`, the `console` mail provider (mails and their links are printed to the log; set
`MAIL_OUTBOX_DIR=.data/mail` to also keep them as JSON files) and the local storage provider. Open <http://localhost:3000/api/docs>.

Seed an admin (development): `SEED_ADMIN_EMAIL=admin@nova.test SEED_ADMIN_PASSWORD='Admin-pass-123456'
npm run prisma:seed -w @nova/api`. In production the seed refuses weak/placeholder passwords.

## Scripts

| Script                          | Purpose                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------- |
| `npm run build`                 | `prisma generate` + `tsc -p tsconfig.build.json` → `dist/`                       |
| `npm start` / `start:prod`      | run `dist/main.js`                                                               |
| `npm run start:dev`             | incremental build + restart on change (`scripts/dev.mjs`)                        |
| `npm run lint`                  | ESLint (flat config) + `tsc --noEmit` over src, tests, scripts                   |
| `npm run format`                | Prettier (repo `.prettierrc.json`)                                               |
| `npm test`                      | unit tests (`src/**/*.spec.ts`, no database)                                     |
| `npm run test:e2e`              | e2e tests against real PostgreSQL `nova_api_test` + Redis DB 2 (env-overridable) |
| `npm run prisma:generate`       | regenerate the client into `src/generated/prisma` (git-ignored)                  |
| `npm run prisma:migrate:deploy` | `prisma migrate deploy` using `DATABASE_URL`                                     |
| `npm run prisma:migrate:dev`    | create/apply a migration in development                                          |
| `npm run prisma:migrate:verify` | prove migrations and `schema.prisma` produce the same schema (empty diff)        |
| `npm run seed:demo`             | deterministic ≈20k-video dataset for local perf checks (never in production)     |
| `npm run prisma:seed`           | idempotent seed (`prisma/seed.ts`)                                               |
| `npm run openapi:export`        | compile and write `packages/shared-contracts/openapi.json`                       |
| `npm run openapi:check`         | fail when the committed OpenAPI snapshot is stale (CI)                           |

Why `node --experimental-vm-modules` in the test scripts: NestJS 12 ships ESM only and is consumed from CommonJS
output; Jest needs the flag to load it. `tsx`/esbuild cannot run NestJS (no `emitDecoratorMetadata`), hence the
`tsc --watch` dev runner; only the DI-free `prisma/seed.ts` runs with `tsx`.

### Running the e2e tests

```bash
createdb nova_api_test                              # migrations are applied by the global setup
# optional: TEST_DATABASE_URL=postgresql://…/nova_api_int_test TEST_REDIS_URL=redis://localhost:6379/6
npm run test:e2e -w @nova/api                       # whole suite
npm run test:e2e -w @nova/api -- test/auth.e2e-spec.ts -t "refresh"   # a single spec/test
```

`test/setup-e2e-env.ts` pins the environment (database `nova_api_test` or `TEST_DATABASE_URL`, Redis DB 2 or `TEST_REDIS_URL`, console mail captured in
memory, cheap Argon2, huge throttles). The harness refuses to run against a database that is not named `*_test`.
Use `--detectOpenHandles` to debug a suite that does not exit.

## Docker

`services/api/Dockerfile` (build context = repository root) has two targets: `migrate` (Prisma CLI only; runs
`prisma migrate deploy` and exits) and `runtime` (non-root, production dependencies, `HEALTHCHECK` on `/health/live`).
`docker compose --profile app up -d --build` starts migrate → api → video-worker (shared `QUEUE_PREFIX`, 75 s stop
grace) and the admin dashboard (`apps/admin/Dockerfile`, port 3001). Builds need ≈3 GB of free disk; run
`COMPOSE_PARALLEL_LIMIT=1` on small machines. The image logs JSON when `pino-pretty` (a devDependency) is absent.

## Environment

All variables are validated at boot with zod (`src/config/env.schema.ts`) – the process exits listing **every**
problem. The full catalogue with comments is the root `.env.example`; the contract's §6 lists the owners
(api / worker / admin / mobile). Notable API variables:

| Variable                                                          | Notes                                                            |
| ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| `DATABASE_URL`, `REDIS_URL`                                       | required in production (dev defaults exist)                      |
| `JWT_ACCESS_SECRET`, `INTERNAL_API_TOKEN`, `MEDIA_SIGNING_SECRET` | production: ≥ 32 chars, not a placeholder, distinct              |
| `CORS_ORIGINS`                                                    | comma-separated allow-list (no wildcard in production)           |
| `TRUST_PROXY`                                                     | `false` / hop count / `true` / subnet list                       |
| `APP_PUBLIC_URL`, `APP_DEEP_LINK_SCHEME`                          | base of the e-mail links (`/verify-email?token=…`, `nova://…`)   |
| `MAIL_PROVIDER` (`console` \| `smtp`), `SMTP_*`                   | production requires `smtp`                                       |
| `STORAGE_*`, `API_PUBLIC_URL`                                     | forwarded to `@nova/storage` (`storageConfigFromEnv`)            |
| `QUEUE_PREFIX`                                                    | BullMQ key prefix (default `bull`; must match the video worker)  |
| `THROTTLE_*`                                                      | default / `auth` / `sensitive` rate-limit presets                |
| `MAINTENANCE_ENABLED`, `MAIL_QUEUE_ENABLED`                       | switch scheduled jobs / queued mail off (tests, one-off scripts) |

## Project structure

```
services/api
├── prisma/                 schema.prisma, seed.ts
├── prisma.config.ts        Prisma 7 datasource/config
├── scripts/dev.mjs         development runner
├── src
│   ├── main.ts / bootstrap.ts  entry + app setup (prefix `api`, URI version v1, Helmet, CORS, pipes, Swagger, shutdown hooks)
│   ├── app.module.ts       wiring + global guards / filter / pipe
│   ├── config/             zod env schema → typed AppConfigService
│   ├── database/           PrismaService (adapter-pg), seed helpers
│   ├── common/             cross-cutting building blocks (see API_DEVELOPMENT.md)
│   │   ├── auth/ audit/ errors/ health/ http/ logging/ mail/ maintenance/ media/
│   │   ├── pagination/ presenters/ privacy/ queues/ redis/ settings/ swagger/ throttling/ validation/
│   ├── modules/            feature modules (auth, users implemented; the rest are empty shells)
│   └── openapi/            OpenAPI export script
└── test/                   e2e specs, helpers (test app, factories, fake storage, counters oracle)
```

Feature modules live in `src/modules/<name>/` as `<name>.module.ts`, `<name>.controller.ts`,
`<name>.service.ts`, `dto/`. Implemented: **auth**, **users** (`/me`). Registered but empty (to be filled in):
videos, feed, social, comments, profiles, projects, messaging, notifications, search, stories, share,
moderation, admin, analytics, media, categories, discover, internal.

## Adding a module

1. Fill in `src/modules/<name>/<name>.module.ts` (already imported by `AppModule`); add controllers/providers.
   Infrastructure modules are global – inject `PrismaService`, `RedisService`, `AuditService`,
   `VisibilityService`, `RelationshipsService`, `MediaUrlService`, `UserPresenter`, `AppSettingsService`,
   `MailService`, `QueuesService`, `AppConfigService` directly, no imports needed.
2. Controllers: `@ApiTags('<Module>')`, `@Controller('<path>')` (the global prefix and version `v1` are applied
   automatically), explicit decorators for auth (`@Public()`, `@OptionalAuth()`, `@RequirePermissions(...)`).
3. DTOs: `class-validator` + `@ApiProperty`; the global pipe whitelists and rejects unknown properties.
4. Document every endpoint (`@ApiOperation`, `@ApiOkResponse({ type })`, `@ApiErrorResponse(status, text)`).
5. Reuse the visibility builders, relation service, pagination helpers and `ApiException` – see
   `docs/development/API_DEVELOPMENT.md`.
6. Add unit tests next to the code and e2e tests in `test/<name>.e2e-spec.ts`; run `npm run openapi:export`
   and commit the updated `packages/shared-contracts/openapi.json`.
7. Background work: register a handler with `@MaintenanceTask({ job })` (no edits to the maintenance module) or
   a BullMQ processor on a queue from `QUEUES`.

## Operations

- Health: `GET /health/live` (process) and `GET /health/ready` (PostgreSQL + Redis; `503` otherwise) –
  unversioned and unprefixed, for load balancers/Kubernetes.
- Logs: JSON (pino) in production, pretty in development. Every request carries `x-request-id` (echoed in the
  `X-Request-Id` header and in every error body). `authorization`, cookies, passwords and tokens are redacted.
- Graceful shutdown: `SIGTERM` drains HTTP, closes BullMQ, Redis and PostgreSQL.
- Maintenance jobs (BullMQ `maintenance` queue, registered idempotently at boot unless
  `MAINTENANCE_ENABLED=false`): `delete-expired-accounts` (30 min), plus the schedules of later modules.
- Mail: `console` (dev) or `smtp` (nodemailer) through the `mail` queue (3 attempts, exponential backoff).
