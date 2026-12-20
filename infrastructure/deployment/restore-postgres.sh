#!/usr/bin/env bash
# Restores a dump produced by backup-postgres.sh into a database.
#
#   infrastructure/deployment/restore-postgres.sh <dump-file> [--target-db NAME] [--create] [--yes]
#
#   --target-db NAME  database to restore INTO (default: the configured production database)
#   --create          create the target database first (it must not exist)
#   --yes             required to overwrite an existing, non-empty database (objects are dropped and recreated)
#
# Disaster recovery sequence (docs/DEPLOYMENT.md): stop api/worker/admin, restore, start the API (the migrate job
# applies anything newer than the dump), verify /health/ready. To rehearse without touching production use
# restore-drill.sh instead.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

dump=""; target="$DB_NAME"; create=0; yes=0
while [ $# -gt 0 ]; do
  case "$1" in
    --target-db) target="${2:?--target-db needs a value}"; shift 2 ;;
    --create) create=1; shift ;;
    --yes) yes=1; shift ;;
    -*) die "unknown option: $1" ;;
    *) dump="$1"; shift ;;
  esac
done
[ -n "$dump" ] && [ -f "$dump" ] || die "usage: restore-postgres.sh <dump-file> [--target-db NAME] [--create] [--yes]"
[[ "$target" =~ ^[A-Za-z0-9_]+$ ]] || die "invalid database name: $target"

if [ -f "$dump.sha256" ]; then
  (cd "$(dirname "$dump")" && sha256sum --check --status "$(basename "$dump").sha256") \
    || die "checksum mismatch for $dump"
  log "checksum verified"
fi

exists="$(sql_admin "SELECT 1 FROM pg_database WHERE datname = '$target'")"
if [ "$create" = 1 ]; then
  [ -z "$exists" ] || die "database '$target' already exists (drop --create)"
  sql_admin "CREATE DATABASE \"$target\"" >/dev/null
elif [ -z "$exists" ]; then
  die "database '$target' does not exist (use --create)"
else
  tables="$(pgx psql -d "$target" -qAt -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")"
  if [ "$tables" -gt 0 ] && [ "$yes" != 1 ]; then
    die "database '$target' already contains $tables tables; pass --yes to overwrite it"
  fi
fi

log "restoring $dump → '$target'"
pgx pg_restore --dbname "$target" --clean --if-exists --no-owner --no-privileges --exit-on-error <"$dump"
log "restore finished"
