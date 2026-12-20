# Contributing to PROJECT_NOVA

Thanks for helping build the platform! This guide explains how to set up, work, and get changes merged.
Read `AGENTS.md`, `docs/ARCHITECTURE.md` and `docs/PROJECT_STATUS.md` first.

## Getting started

1. Prerequisites: Node.js ≥ 22, npm ≥ 10, Docker (with Compose v2), Flutter 3.41+ (for `apps/mobile`), FFmpeg (only when running the worker outside Docker).
2. `cp .env.example .env` and adjust values (development defaults work out of the box).
3. `npm install` (installs every workspace) and `docker compose up -d` (Postgres, Redis, Mailpit).
4. Prepare the database: `npm run prisma:migrate:deploy -w @nova/api && npm run prisma:seed -w @nova/api`.
5. Run what you need – see `README.md` ("Running the application") and `docs/development/DEVELOPMENT_WORKFLOW.md`.

## Workflow

- Branch from `main` using `feat/…`, `fix/…`, `chore/…`, `docs/…`, `refactor/…` (see `docs/development/BRANCH_STRATEGY.md`).
- Keep pull requests focused and small enough to review. Link the issue. Fill in the PR template.
- Commit messages follow **Conventional Commits** (`feat(api): add comment replies`). Scopes: `api`, `worker`, `mobile`, `admin`, `storage`, `contracts`, `infra`, `docs`, `ci`.
- **Contracts first:** API changes start in `docs/api/API_CONTRACT.md` / `services/api/prisma/schema.prisma`; update mobile and admin in the same PR or an immediately following one. The OpenAPI snapshot (`packages/shared-contracts/openapi.json`) must be regenerated (`npm run openapi:export -w @nova/api`).
- **Database changes** need a Prisma migration (`npm run prisma:migrate:dev -w @nova/api -- --name <what>`), never edit applied migrations.

## Quality gates (must pass before review)

| Area             | Commands                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------ |
| Everything JS/TS | `npm run format:check && npm run lint && npm run build && npm test`                        |
| API e2e          | `npm run test:e2e -w @nova/api` (needs Postgres + Redis from `docker compose up -d`)       |
| Mobile           | `cd apps/mobile && dart format --set-exit-if-changed . && flutter analyze && flutter test` |
| Compose          | `docker compose config -q`                                                                 |

CI (`.github/workflows`) runs the same checks. Do not disable or skip failing tests to get green – fix the cause.

## Coding standards

See `docs/development/CODING_CONVENTIONS.md`. Highlights: strict TypeScript/Dart analysis, no `any`/`dynamic` without justification,
validate every external input, authorise on the server, no secrets in code, small cohesive modules, tests for behaviour (not implementation details).

## Security

Never commit secrets. Report vulnerabilities privately as described in `SECURITY.md`.

## Code of conduct

Be respectful and constructive. Harassment or discrimination of any kind is not tolerated.
