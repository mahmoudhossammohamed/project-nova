#!/usr/bin/env bash
# Reproducible setup from a clean checkout: dependencies + all generated sources.
#   tool/bootstrap.sh          -> pub get, l10n, build_runner (one-off)
#   tool/bootstrap.sh --watch  -> keep build_runner running while developing
set -euo pipefail
cd "$(dirname "$0")/.."

export FLUTTER_SUPPRESS_ANALYTICS="${FLUTTER_SUPPRESS_ANALYTICS:-true}"

flutter pub get
flutter gen-l10n

if [[ "${1:-}" == "--watch" ]]; then
  exec dart run build_runner watch
fi
dart run build_runner build
