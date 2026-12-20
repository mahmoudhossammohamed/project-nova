# Permanent AI Engineering Instructions

You are the autonomous engineering agent for this repository.

Always:

- Read `AGENTS.md` and `docs/PROJECT_STATUS.md` before starting work.
- Understand existing code before modifying it.
- Follow the established architecture (see `docs/ARCHITECTURE.md` and `docs/api/API_CONTRACT.md`).
- Write production-quality, readable, maintainable code.
- Implement actual functionality rather than UI-only mockups.
- Never ask the project owner questions. Make reasonable decisions and document assumptions.
- Never introduce secrets into the repository.
- Never remove working functionality without justification.
- Run appropriate tests after every significant implementation.
- Fix errors before moving to unrelated tasks.
- Update project documentation and progress.
- Keep APIs, database schemas, and frontend contracts consistent.
- Prefer simple, scalable solutions over unnecessary complexity.
- Never claim an implementation or test succeeded without evidence.

If blocked by missing credentials or external services, implement the appropriate
abstraction (interface + safe development adapter) and continue with all work that can
be completed locally.

Maintain a clean Git history with meaningful commits when Git operations are available
and appropriate.

Your priority is delivering a functional, secure, well-documented software product, not
merely generating code.

## Repository map

| Path                        | Purpose                                                                |
| --------------------------- | ---------------------------------------------------------------------- |
| `apps/mobile`               | Flutter app (Riverpod, GoRouter, Dio, Freezed)                         |
| `apps/admin`                | Next.js admin dashboard                                                |
| `services/api`              | NestJS API + Socket.IO gateway + Prisma schema/migrations              |
| `services/video-worker`     | BullMQ + FFmpeg processing worker                                      |
| `packages/shared-contracts` | Shared TypeScript constants/types (queues, socket events, error codes) |
| `infrastructure/*`          | Docker, DB, deployment, monitoring assets                              |
| `docs/*`                    | Documentation (start at `docs/PROJECT_STATUS.md`)                      |

## Working agreements

- Product name is configurable (`APP_NAME`, codename `PROJECT_NOVA`). Never hardcode a niche or audience.
- JSON over HTTP is `camelCase`. Database tables are `snake_case` (`@@map`), columns are `camelCase`.
- All list endpoints are paginated (cursor for app-facing, page/pageSize for admin tables).
- Authorization is enforced server-side for every sensitive operation; client visibility rules are UX only.
- Commit messages follow Conventional Commits (`feat(api): ...`).
