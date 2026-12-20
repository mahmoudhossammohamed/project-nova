#!/usr/bin/env bash
# Logical PostgreSQL backup: custom-format pg_dump (compressed, restorable selectively and in parallel),
# integrity-checked, checksummed and pruned by age.
#
#   infrastructure/deployment/backup-postgres.sh
#
# Environment (all optional):
#   BACKUP_DIR             target directory                        (default ./backups, mode 700)
#   BACKUP_RETENTION_DAYS  delete dumps older than N days          (default 14)
#   BACKUP_MIN_KEEP        …but always keep the newest N dumps     (default 3)
#   BACKUP_POST_HOOK       command run with the dump path as $1 (copy off-site: `aws s3 cp`, `rclone copy`, …)
#   NOVA_PG_MODE, ENV_FILE, COMPOSE_FILE, PG*  see lib.sh
#
# Schedule it from the host (and ship the files off the host – a backup on the same disk is not a backup):
#   17 2 * * *  cd /opt/nova && infrastructure/deployment/backup-postgres.sh >> /var/log/nova-backup.log 2>&1
# Media objects are NOT in this dump: use object-storage versioning/replication (docs/DEPLOYMENT.md).
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

BACKUP_DIR="${BACKUP_DIR:-$ROOT_DIR/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
MIN_KEEP="${BACKUP_MIN_KEEP:-3}"

umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
final="$BACKUP_DIR/nova-${DB_NAME}-${stamp}.dump"
partial="$final.partial"
trap 'rm -f "$partial"' EXIT

log "dumping database '$DB_NAME' (mode: $NOVA_PG_MODE) → $final"
pgx pg_dump -d "$DB_NAME" --format=custom --compress=6 --no-owner --no-privileges >"$partial"

# A dump that cannot be listed is useless: fail loudly instead of keeping it.
entries="$(pgx pg_restore --list <"$partial" | grep -vc '^;' || true)"
[ "$entries" -gt 0 ] || die "dump verification failed (no restorable objects)"
mv "$partial" "$final"
(cd "$BACKUP_DIR" && sha256sum "$(basename "$final")" >"$(basename "$final").sha256")
log "ok: $(du -h "$final" | cut -f1), $entries catalogue entries, sha256 written"

# Retention: delete dumps older than RETENTION_DAYS but never go below MIN_KEEP files.
mapfile -t dumps < <(ls -1t "$BACKUP_DIR"/nova-"${DB_NAME}"-*.dump 2>/dev/null || true)
index=0
for dump in "${dumps[@]}"; do
  index=$((index + 1))
  [ "$index" -le "$MIN_KEEP" ] && continue
  if [ -n "$(find "$dump" -mtime +"$RETENTION_DAYS" -print 2>/dev/null)" ]; then
    rm -f "$dump" "$dump.sha256"
    log "pruned $(basename "$dump")"
  fi
done

if [ -n "${BACKUP_POST_HOOK:-}" ]; then
  log "running post hook"
  bash -c "$BACKUP_POST_HOOK" _ "$final"
fi
echo "$final"
