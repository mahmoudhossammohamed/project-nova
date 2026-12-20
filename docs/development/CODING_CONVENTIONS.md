# Coding conventions

## General

- Readability first. Small modules with one reason to change (SOLID); prefer composition and dependency injection; no hidden global state.
- Names describe intent (`getVisibleVideosForViewer`, not `getData`). Booleans read as predicates (`isFollowing`, `canView`).
- JSON over HTTP is `camelCase`; DB tables `snake_case` via `@@map`; env vars `UPPER_SNAKE_CASE`; files `kebab-case.ts` (TS) / `snake_case.dart` (Dart).
- No dead code, commented-out code or placeholder TODOs for required behaviour. Track follow-ups as issues.
- Errors are meaningful and typed; never swallow exceptions; never leak internals/PII/secrets in messages or logs.

## TypeScript (API, worker, admin)

- `strict` on; no `any` (use `unknown` + narrowing), no non-null assertions without a comment, exhaustive `switch` on enums.
- API layering: controller (HTTP/DTO/Swagger) → service (business rules, transactions) → repository/Prisma. Controllers contain no business logic.
- DTOs validate and document every field (class-validator + Swagger decorators); responses use explicit presenters (never return raw Prisma rows).
- Authorisation is declared on the route (`@RequirePermissions`, ownership checks in services) and covered by tests.
- Database: transactions for multi-step writes and counters, keyset pagination for large lists, `select`/`include` that avoid N+1, indexes for every filter/sort in hot paths.
- Prettier + ESLint are the source of truth for formatting.

## Dart / Flutter

- Clean architecture, feature-first: `features/<name>/{data,domain,presentation}`; shared code in `core/`.
- Riverpod for state (immutable state objects, providers overridable in tests), GoRouter for navigation, Dio for HTTP behind repositories.
- Widgets are small and `const` where possible; no business logic in widgets; dispose controllers (video, animation, text) deterministically.
- Strings live in ARB files (EN + AR); layouts use directional (`EdgeInsetsDirectional`, `AlignmentDirectional`) APIs so RTL works.
- Every interactive element has a semantic label and a ≥ 48 dp tap target.

## Testing

- Test behaviour and contracts, not implementation. Unit tests for pure logic, integration tests against real Postgres/Redis for data rules (visibility, counters, auth), widget tests for UI states.
- Tests must be deterministic (no sleeps for synchronisation where an event/condition can be awaited) and independent.

## Git & reviews

- Conventional Commits; small PRs; reviewers check correctness, security (authz!), tests, docs and API-contract consistency.
