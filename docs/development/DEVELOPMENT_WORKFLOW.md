# Development workflow

For a new developer: get the stack running (below), then read
[`CODING_CONVENTIONS.md`](CODING_CONVENTIONS.md) and [`BRANCH_STRATEGY.md`](BRANCH_STRATEGY.md). Deeper per-area
guides: [`API_DEVELOPMENT.md`](API_DEVELOPMENT.md), [`ADMIN_DASHBOARD.md`](ADMIN_DASHBOARD.md),
[`MOBILE_DEVELOPMENT.md`](MOBILE_DEVELOPMENT.md), [`PUSH_NOTIFICATIONS.md`](PUSH_NOTIFICATIONS.md).

## First-time setup

Prerequisites: Node.js ≥ 22 and npm ≥ 10, Docker with Compose v2, Git; FFmpeg (with ffprobe) for the worker and its tests;
Flutter 3.41 (stable) only if you work on the mobile app.

```bash
git clone <repo> project-nova && cd project-nova
scripts/dev-setup.sh          # .env from .env.example, npm install, postgres + redis + mailpit, migrate, seed
```

The script is idempotent. Afterwards run each service in its own terminal:

```bash
npm run start:dev -w @nova/api            # API + Swagger: http://localhost:3000/api/docs  (health: /health/ready)
npm run dev -w @nova/video-worker         # transcoding worker (health on :3100/health)
cp apps/admin/.env.example apps/admin/.env.local   # once; set ADMIN_SESSION_SECRET (≥ 32 chars)
npm run dev -w @nova/admin                # dashboard: http://localhost:3001
cd apps/mobile && tool/bootstrap.sh && flutter run --dart-define=API_BASE_URL=http://10.0.2.2:3000
```

Mail (verification, password reset) is caught by Mailpit at <http://localhost:8025>. Create a staff account for the
dashboard with `SEED_ADMIN_EMAIL=admin@nova.test SEED_ADMIN_PASSWORD='Admin-pass-123456' npm run prisma:seed -w @nova/api`.
Optionally run the whole stack in containers: `docker compose up -d --build` (API, worker, admin, infrastructure).

## Daily flow

1. `git switch main && git pull --ff-only && npm install` (rerun `tool/bootstrap.sh` when Dart models change).
2. Branch (`feat/…`, `fix/…`, see the branch strategy), change code **and** tests **and** docs in the same commit series.
3. Fast feedback while developing: the API `start:dev` watcher; `npm test -w <workspace>`; `flutter test <path>`.
4. Before pushing: `scripts/check-all.sh` (add `--no-mobile` without Flutter, `--no-docker` without Docker). It runs the same
   checks as CI: format, lint, build, unit tests, migrations, OpenAPI snapshot, e2e, env docs, secret scan, audit,
   compose validation.
5. Commit with Conventional Commits (`feat(videos): …`), open a PR; CI must be green.

Common chores:

| Task                            | Command                                                                                                                                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Change the database schema      | edit `services/api/prisma/schema.prisma`, `npm run prisma:migrate:dev -w @nova/api -- --name <change>`, commit the migration, `npm run prisma:migrate:verify -w @nova/api`                                                        |
| Change an API route/DTO         | implement, then `npm run openapi:export -w @nova/api` and, for new routes, review/regenerate the route inventory (`UPDATE_ROUTE_INVENTORY=1 npm run test:e2e -w @nova/api -- route-inventory`), update `docs/api/API_CONTRACT.md` |
| Add an environment variable     | add it to the zod schema, `.env.example`, `scripts/gen-env-docs.mjs` metadata, then `node scripts/gen-env-docs.mjs --write`                                                                                                       |
| Format everything               | `npm run format` (Dart: `dart format .`)                                                                                                                                                                                          |
| Reset the local database        | `docker compose down -v && scripts/dev-setup.sh` (**deletes local data and uploaded media**)                                                                                                                                      |
| Process a video without a queue | `npm run process:file -w @nova/video-worker -- <file>` (`-- ./clip.mp4 --out ./out`, see the worker README)                                                                                                                       |

## Troubleshooting

| Symptom                                                                                                                | Cause and fix                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm install` warns about install scripts of `@firebase/util` or `protobufjs`                                          | npm ≥ 11 requires an allow-list for dependency install scripts. `package.json` → `allowScripts` lists the approved ones (argon2, prisma, esbuild). The two warned packages work without their scripts; approve them only if you know you need them. If `argon2` or `prisma` fail with “native module not found”, run `npm rebuild argon2 prisma @prisma/engines`. |
| `EADDRINUSE` / “port already in use”                                                                                   | Defaults: API 3000, admin 3001, worker health 3100, PostgreSQL 5432, Redis 6379, Mailpit 1025/8025, S3 profile 8333, prod Caddy 80/443. Find the owner with `ss -ltnp \| grep :3000`, stop it, or change `API_PORT`, `ADMIN_PORT`, `POSTGRES_PORT`, `REDIS_PORT` (compose) / `PORT` (API) in `.env`.                                                              |
| API exits with `Invalid configuration:`                                                                                | The message names the variable. Copy the missing line from `.env.example`; compare with [`../ENVIRONMENT_SETUP.md`](../ENVIRONMENT_SETUP.md). The API reads `services/api/.env`, then the repository `.env`.                                                                                                                                                      |
| `ECONNREFUSED 127.0.0.1:5432` or `:6379`                                                                               | Infrastructure is down: `docker compose up -d --wait postgres redis mailpit`; check `docker compose ps`. A host-installed PostgreSQL on 5432 also collides with the container.                                                                                                                                                                                    |
| `password authentication failed for user "nova"`                                                                       | Credentials in `DATABASE_URL` differ from the volume’s: the compose default is `nova` / `nova_dev_password`. After changing `POSTGRES_PASSWORD` recreate the volume (`docker compose down -v`).                                                                                                                                                                   |
| e2e: `Refusing to run e2e tests: the database name must end with "_test"` or `database "nova_api_test" does not exist` | Create it once: `docker compose exec postgres createdb -U nova nova_api_test`, then `TEST_DATABASE_URL=postgresql://nova:nova_dev_password@localhost:5432/nova_api_test`. The e2e global setup **drops the `public` schema** of that database.                                                                                                                    |
| `extension "pg_trgm" is not available` / permission denied on `CREATE EXTENSION`                                       | Use the compose PostgreSQL (extensions are preinstalled by `infrastructure/docker/postgres/init`) or run `CREATE EXTENSION pg_trgm; CREATE EXTENSION unaccent;` as a superuser.                                                                                                                                                                                   |
| `@prisma/client did not initialize` / missing `generated/prisma`                                                       | `npm run prisma:generate -w @nova/api` (the API `build` does it too).                                                                                                                                                                                                                                                                                             |
| Migration drift or “migration failed” in `prisma:migrate:dev`                                                          | Never edit an applied migration. For a scratch dev database: `npm run prisma:migrate:deploy -w @nova/api`; if it is broken beyond repair, reset with the command above.                                                                                                                                                                                           |
| Worker: `ffmpeg: command not found`, `ffprobe` errors, tests fail on transcoding                                       | Install FFmpeg ≥ 5 (`sudo apt-get install -y ffmpeg`, `brew install ffmpeg`) or set `FFMPEG_PATH` / `FFPROBE_PATH` (see [`../ENVIRONMENT_SETUP.md`](../ENVIRONMENT_SETUP.md)).                                                                                                                                                                                    |
| Videos stay `PROCESSING`                                                                                               | The worker is not running, uses another `QUEUE_PREFIX`/`INTERNAL_API_TOKEN` than the API, or cannot reach `API_INTERNAL_URL`. Check the worker log and `curl localhost:3100/health`.                                                                                                                                                                              |
| Admin: `Cannot find module '@nova/shared-contracts'` or stale types                                                    | `npm run ensure:contracts -w @nova/admin` (builds the contracts package); `dev`, `build`, `test` already do this.                                                                                                                                                                                                                                                 |
| Admin login loops or says unauthorised                                                                                 | `ADMIN_SESSION_SECRET` missing/short, `API_BASE_URL` wrong, or the account is not staff (seed an admin). Over plain HTTP in production set `ADMIN_COOKIE_SECURE=false` only for rehearsals.                                                                                                                                                                       |
| Flutter: `Target of URI doesn't exist: …g.dart / .freezed.dart` or missing `AppLocalizations`                          | Generated code is not committed: run `tool/bootstrap.sh` (`--watch` while editing models).                                                                                                                                                                                                                                                                        |
| Flutter on an Android emulator cannot reach the API                                                                    | Use `--dart-define=API_BASE_URL=http://10.0.2.2:3000` (emulator → host). On a device use the host LAN IP; the API must listen on all interfaces (the default).                                                                                                                                                                                                    |
| `scripts/check-all.sh` fails at `format:check`                                                                         | Run `npm run format` and commit. Generated environment tables are protected by prettier-ignore markers; update them with `node scripts/gen-env-docs.mjs --write`.                                                                                                                                                                                                 |
| Disk fills up during Docker builds                                                                                     | `docker builder prune -af && docker image prune -af`; production images are ≈ 3.5 GB in total.                                                                                                                                                                                                                                                                    |
| Redis `OOM` / BullMQ warnings about eviction policy                                                                    | Redis must run with `maxmemory-policy noeviction` (the compose files do).                                                                                                                                                                                                                                                                                         |
