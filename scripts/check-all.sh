#!/usr/bin/env bash
# Runs every available quality gate locally (same checks as CI, minus Docker image builds).
# Usage: scripts/check-all.sh [--no-e2e] [--no-mobile]
set -uo pipefail
cd "$(dirname "$0")/.."

RUN_E2E=1
RUN_MOBILE=1
for arg in "$@"; do
  case "$arg" in
    --no-e2e) RUN_E2E=0 ;;
    --no-mobile) RUN_MOBILE=0 ;;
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
if [ "$RUN_E2E" = 1 ]; then
  step "API e2e tests" npm run test:e2e -w @nova/api
fi
step "docker compose config" docker compose config -q

if [ "$RUN_MOBILE" = 1 ] && command -v flutter >/dev/null 2>&1; then
  step "mobile: pub get" bash -c "cd apps/mobile && flutter pub get"
  step "mobile: codegen" bash -c "cd apps/mobile && dart run build_runner build --delete-conflicting-outputs && flutter gen-l10n"
  step "mobile: format" bash -c "cd apps/mobile && dart format --set-exit-if-changed ."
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
