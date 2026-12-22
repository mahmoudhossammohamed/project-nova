#!/usr/bin/env bash
# Creates / refreshes the least-privilege runtime role of the API in an EXISTING production database
# (fresh volumes get it from infrastructure/docker/postgres/init/02-app-role.sh). Idempotent.
#
#   APP_DB_USER=nova_app APP_DB_PASSWORD="$(openssl rand -hex 32)" infrastructure/deployment/create-app-role.sh
#   then set APP_DB_USER / APP_DB_PASSWORD in .env.production and `docker compose … up -d api`.
set -euo pipefail
cd "$(dirname "$0")/../.."

: "${APP_DB_USER:?APP_DB_USER is required}"
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD is required}"
ENV_FILE="${ENV_FILE:-.env.production}"
COMPOSE=(docker compose --env-file "$ENV_FILE" -f docker-compose.prod.yml)

"${COMPOSE[@]}" exec -T -e APP_DB_USER -e APP_DB_PASSWORD postgres \
  sh /docker-entrypoint-initdb.d/02-app-role.sh
