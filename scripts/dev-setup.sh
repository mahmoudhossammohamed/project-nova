#!/usr/bin/env bash
# One-shot local development setup: env file, dependencies, infrastructure containers, database.
# Usage: scripts/dev-setup.sh [--skip-mobile]
set -euo pipefail
cd "$(dirname "$0")/.."

need() { command -v "$1" >/dev/null 2>&1 || { echo "✖ missing prerequisite: $1 ($2)"; exit 1; }; }
need node "Node.js >= 22"
need npm "npm >= 10"
need docker "Docker with Compose v2"
docker compose version >/dev/null 2>&1 || { echo "✖ Docker Compose v2 plugin is required"; exit 1; }

node_major=$(node -p "process.versions.node.split('.')[0]")
[ "$node_major" -ge 22 ] || { echo "✖ Node.js >= 22 required (found $(node -v))"; exit 1; }

if [ ! -f .env ]; then
  cp .env.example .env
  echo "✔ created .env from .env.example (development defaults – review before sharing the machine)"
fi

echo "→ installing JavaScript/TypeScript dependencies"
npm install

echo "→ starting infrastructure (Postgres, Redis, Mailpit)"
docker compose up -d --wait postgres redis mailpit

echo "→ preparing the database"
npm run prisma:generate -w @nova/api
npm run prisma:migrate:deploy -w @nova/api
npm run prisma:seed -w @nova/api

if [ "${1:-}" != "--skip-mobile" ] && command -v flutter >/dev/null 2>&1; then
  echo "→ preparing the Flutter app"
  (cd apps/mobile && flutter pub get && dart run build_runner build --delete-conflicting-outputs && flutter gen-l10n)
fi

cat <<'EOF'

✔ Setup complete. Next steps:
  API:     npm run start:dev -w @nova/api          (http://localhost:3000/api/docs)
  Worker:  npm run dev -w @nova/video-worker
  Admin:   npm run dev -w @nova/admin               (http://localhost:3001)
  Mobile:  cd apps/mobile && flutter run --dart-define=API_BASE_URL=http://10.0.2.2:3000
  Mail:    http://localhost:8025 (Mailpit inbox for verification / reset e-mails)
EOF
