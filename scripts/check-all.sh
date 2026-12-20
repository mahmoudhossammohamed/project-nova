#!/usr/bin/env bash
# Runs the quality gates of .github/workflows/ci.yml locally (minus Docker image builds and CI-only
# dependency review). Needs PostgreSQL + Redis for the migration check and the API e2e tests
# (`docker compose up -d --wait postgres redis`, DATABASE_URL/REDIS_URL as in .env.example).
# Usage: scripts/check-all.sh [--no-e2e] [--no-mobile] [--no-docker]
set -uo pipefail
cd "$(dirname "$0")/.."

RUN_E2E=1
RUN_MOBILE=1
RUN_DOCKER=1
for arg in "$@"; do
  case "$arg" in
    --no-e2e) RUN_E2E=0 ;;
    --no-mobile) RUN_MOBILE=0 ;;
    --no-docker) RUN_DOCKER=0 ;;
    *) echo "unknown option: $arg"; exit 2 ;;
  esac
done

failures=()
step() {
  local name="$1"; shift
  echo; echo "━━ $name"
  if "$@"; then echo "✔ $name"; else echo "✖ $name"; failures+=("$name"); fi
}

step "format (prettier)" npm run format:check
step "lint (all workspaces)" npm run lint
step "build (all workspaces)" npm run build
step "unit tests (all workspaces)" npm test
step "migrations match schema.prisma" npm run prisma:migrate:verify -w @nova/api
step "OpenAPI snapshot is up to date" npm run openapi:check -w @nova/api
if [ "$RUN_E2E" = 1 ]; then
  step "API e2e tests" npm run test:e2e -w @nova/api
fi
step "env docs match the schemas" node scripts/gen-env-docs.mjs --check
step "secret scan" scripts/check-secrets.sh
step "npm audit (production, high)" npm audit --omit=dev --audit-level=high
if [ "$RUN_DOCKER" = 1 ]; then
  step "docker compose config (dev)" docker compose config -q
  step "docker compose config (production, example env)" \
    docker compose --env-file .env.production.example -f docker-compose.prod.yml config -q
fi

if [ "$RUN_MOBILE" = 1 ] && command -v flutter >/dev/null 2>&1; then
  step "mobile: dependencies + codegen" apps/mobile/tool/bootstrap.sh
  step "mobile: format" bash -c "cd apps/mobile && dart format --output=none --set-exit-if-changed ."
  step "mobile: analyze" bash -c "cd apps/mobile && flutter analyze"
  step "mobile: tests" bash -c "cd apps/mobile && flutter test"
elif [ "$RUN_MOBILE" = 1 ]; then
  echo "• flutter not found – skipping mobile checks"
fi

echo
if [ ${#failures[@]} -eq 0 ]; then
  echo "✔ all checks passed"
else
  echo "✖ failed: ${failures[*]}"
  exit 1
fi
