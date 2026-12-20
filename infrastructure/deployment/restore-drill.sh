#!/usr/bin/env bash
# Restore drill: proves that the newest backup really restores. Restores into a throw-away scratch database,
# verifies it, then drops it. Nothing of the live database is touched. Run it after every infrastructure change
# and at least monthly (docs/DEPLOYMENT.md#restore-drill).
#
#   infrastructure/deployment/restore-drill.sh [dump-file]      (default: newest dump in $BACKUP_DIR)
#
# Checks: checksum, pg_restore without errors, every Prisma migration of this repository is recorded in
# `_prisma_migrations`, the core tables exist, and row counts are printed for a human sanity check.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"
dump="${1:-$(ls -1t "$BACKUP_DIR"/nova-*.dump 2>/dev/null | head -n1 || true)}"
[ -n "$dump" ] && [ -f "$dump" ] || die "no dump found (run backup-postgres.sh first or pass a path)"

scratch="nova_restore_drill_$(date -u +%Y%m%d%H%M%S)_$RANDOM"
cleanup() { sql_admin "DROP DATABASE IF EXISTS \"$scratch\"" >/dev/null 2>&1 || true; log "scratch database dropped"; }
trap cleanup EXIT

log "drill: $dump → scratch database $scratch"
"$(dirname "${BASH_SOURCE[0]}")/restore-postgres.sh" "$dump" --target-db "$scratch" --create

expected="$(find "$ROOT_DIR/services/api/prisma/migrations" -mindepth 1 -maxdepth 1 -type d | wc -l)"
applied="$(pgx psql -d "$scratch" -qAt -c "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL")"
[ "$applied" -ge "$expected" ] || die "migrations: $applied applied in the dump, repository has $expected"
log "migrations recorded: $applied (repository: $expected)"

for table in users videos comments conversations messages; do
  found="$(pgx psql -d "$scratch" -qAt -c "SELECT to_regclass('public.$table') IS NOT NULL")"
  [ "$found" = "t" ] || die "table '$table' is missing from the restored database"
done

log "row counts in the restored copy:"
for table in users videos comments messages; do
  printf '  %-10s %s\n' "$table" "$(pgx psql -d "$scratch" -qAt -c "SELECT count(*) FROM $table")" >&2
done
log "DRILL PASSED"
