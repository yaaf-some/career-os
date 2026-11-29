#!/usr/bin/env bash
# Nightly SQLite backup for the career-os app container (JOB-7).
#
#   scripts/backup-db.sh            # one backup now
#
# Streams a consistent `VACUUM INTO` snapshot out of the running container
# (`career-os-api --backup-stdout`), verifies it with `PRAGMA integrity_check`,
# and keeps CAREER_OS_BACKUP_KEEP_DAYS days of files. Backups contain the
# encrypted Google tokens; they are useless without TOKEN_ENCRYPTION_KEY.
#
# JOB-15: one file per database. The admin's keeps the old name
# (career-os-<stamp>.db); the control database and each household user's
# database get -control.db and -user-<id>.db. An older image without
# --list-dbs gets the single admin backup.
set -euo pipefail

DEST="${CAREER_OS_BACKUP_DIR:-$HOME/Backups/career-os}"
KEEP_DAYS="${CAREER_OS_BACKUP_KEEP_DAYS:-14}"
CONTAINER="${CAREER_OS_CONTAINER:-career-os-app-1}"
DOCKER="${DOCKER:-docker}"
SQLITE="${SQLITE:-sqlite3}"

mkdir -p "$DEST"
chmod 700 "$DEST"
umask 077

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
tmp=""
trap 'if [[ -n "$tmp" ]]; then rm -f "$tmp"; fi' EXIT

# backup_one <--db id or empty> <output file> <count jobs: yes|no>
backup_one() {
  local db="$1" out="$2" count="$3"
  tmp="$out.partial"
  if [[ -n "$db" ]]; then
    "$DOCKER" exec "$CONTAINER" /app/career-os-api --backup-stdout --db "$db" >"$tmp"
  else
    "$DOCKER" exec "$CONTAINER" /app/career-os-api --backup-stdout >"$tmp"
  fi
  local result
  result="$("$SQLITE" "$tmp" 'PRAGMA integrity_check;')"
  if [[ "$result" != "ok" ]]; then
    echo "backup failed integrity_check ($out): $result" >&2
    exit 1
  fi
  local detail=""
  if [[ "$count" == yes ]]; then
    detail=", $("$SQLITE" "$tmp" 'SELECT COUNT(*) FROM jobs;') jobs"
  fi
  mv "$tmp" "$out"
  tmp=""
  echo "$(date -u +%FT%TZ) backup ok: $out ($(wc -c <"$out" | tr -d ' ') bytes$detail)"
}

if listing="$("$DOCKER" exec "$CONTAINER" /app/career-os-api --list-dbs 2>/dev/null)"; then
  while IFS=$'\t' read -r id kind; do
    [[ -z "$id" ]] && continue
    if [[ ! "$id" =~ ^[A-Za-z0-9-]+$ ]]; then
      echo "skipping unexpected database id" >&2
      continue
    fi
    case "$kind" in
      control) backup_one control "$DEST/career-os-$stamp-control.db" no ;;
      admin) backup_one "$id" "$DEST/career-os-$stamp.db" yes ;;
      user) backup_one "$id" "$DEST/career-os-$stamp-user-$id.db" yes ;;
    esac
  done <<<"$listing"
else
  backup_one "" "$DEST/career-os-$stamp.db" yes
fi
trap - EXIT

find "$DEST" -name 'career-os-*.db' -type f -mtime +"$KEEP_DAYS" -delete
