# 0001 – Monorepo with npm workspaces

**Context.** API, worker, admin, shared contracts and the Flutter app evolve together and share contracts (error codes, queue payloads, permissions).
**Decision.** One git repository. JavaScript/TypeScript packages use npm workspaces (`packages/*`, `services/*`, `apps/admin`) with a single lockfile and a shared `tsconfig.base.json`; TypeScript is pinned (`~5.9.3`) because ESLint/ts-jest tooling lags behind new majors. The Flutter app (`apps/mobile`) uses pub and mirrors contracts by hand, guarded by the OpenAPI snapshot.
**Consequences.** Atomic cross-component changes and one CI. Docker builds use the repository root as build context and prune to the needed workspace. pnpm/turborepo can be introduced later without changing the layout.
