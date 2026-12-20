#!/usr/bin/env bash
# Shared helpers for the backup / restore scripts (sourced, not executed).
#
# Two ways to reach PostgreSQL:
#   compose (default)  runs pg_dump / pg_restore / psql INSIDE the `postgres` service of docker-compose.prod.yml
#                      (credentials from the env file; the container accepts local socket connections).
#   direct             uses the client tools on this machine and the libpq variables PGHOST, PGPORT, PGUSER,
#                      PGPASSWORD, PGDATABASE (for managed databases or a local PostgreSQL).
# Select with NOVA_PG_MODE=direct|compose (default compose).

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
NOVA_PG_MODE="${NOVA_PG_MODE:-compose}"
COMPOSE_FILE="${COMPOSE_FILE:-$ROOT_DIR/docker-compose.prod.yml}"
ENV_FILE="${ENV_FILE:-$ROOT_DIR/.env.production}"

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# Reads KEY from the env file without sourcing it (values may contain spaces and angle brackets).
env_value() {
  grep -E "^$1=" "$ENV_FILE" | tail -n1 | cut -d= -f2- || true
}

compose() {
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

if [ "$NOVA_PG_MODE" = "compose" ]; then
  [ -f "$ENV_FILE" ] || die "env file not found: $ENV_FILE (set ENV_FILE=…, or NOVA_PG_MODE=direct)"
  DB_USER="$(env_value POSTGRES_USER)"
  DB_NAME="${PGDATABASE:-$(env_value POSTGRES_DB)}"
  [ -n "$DB_USER" ] && [ -n "$DB_NAME" ] || die "POSTGRES_USER / POSTGRES_DB missing in $ENV_FILE"
  # pg <tool> [args…]  – stdin/stdout are passed through (-T: no TTY).
  pg() { compose exec -T postgres "$@"; }
else
  command -v pg_dump >/dev/null || die "pg_dump not found (install postgresql-client-16 or use NOVA_PG_MODE=compose)"
  DB_USER="${PGUSER:?PGUSER is required in direct mode}"
  DB_NAME="${PGDATABASE:?PGDATABASE is required in direct mode}"
  pg() { "$@"; }
fi

# Runs a libpq tool with the right connection flags: pgx <tool> [args…]
pgx() {
  local tool="$1"; shift
  if [ "$NOVA_PG_MODE" = "compose" ]; then
    pg "$tool" -U "$DB_USER" "$@"
  else
    pg "$tool" "$@"
  fi
}

# SQL helper against the maintenance database: sql_admin "<statement>"
sql_admin() {
  pgx psql -d postgres -v ON_ERROR_STOP=1 -qAt -c "$1"
}
