#!/usr/bin/env bash
# Restore drill for the Litestream replicas in Garage (EVO-6).
#
#   scripts/restore-drill.sh
#
# For every database the app lists (`career-os-api --list-dbs --paths`):
#   1. after a forced sync, the replica in Garage has the live database's
#      newest transaction,
#   2. it restores into a scratch directory on the host,
#   3. the copy passes PRAGMA integrity_check.
# A database with no replica fails the drill, so a household user that
# Litestream did not pick up shows here. The live volume is never mounted:
# restores run in a one-off container that sees only Garage and the scratch
# directory. Exits non-zero if any database fails.
set -euo pipefail

cd "$(dirname "$0")/.."

PROJECT="${CAREER_OS_COMPOSE_PROJECT:-career-os}"
DOCKER="${DOCKER:-docker}"
SQLITE="${SQLITE:-sqlite3}"
VOLUME_DIR="/var/lib/career-os"
# Must match deploy/litestream/litestream.yml: each replica sits at the
# database's path inside the volume.
BUCKET="career-os-litestream"
S3_QUERY="endpoint=http://garage:3900&region=garage&forcePathStyle=true"

env_value() {
  local name="$1" value="${!1:-}"
  if [[ -z "$value" && -f .env ]]; then
    value="$(sed -n "s/^${name}=//p" .env | tail -n 1)"
  fi
  printf '%s' "$value"
}

LITESTREAM_ACCESS_KEY_ID="$(env_value LITESTREAM_ACCESS_KEY_ID)"
LITESTREAM_SECRET_ACCESS_KEY="$(env_value LITESTREAM_SECRET_ACCESS_KEY)"
export LITESTREAM_ACCESS_KEY_ID LITESTREAM_SECRET_ACCESS_KEY
if [[ -z "$LITESTREAM_ACCESS_KEY_ID" || -z "$LITESTREAM_SECRET_ACCESS_KEY" ]]; then
  echo "LITESTREAM_ACCESS_KEY_ID / LITESTREAM_SECRET_ACCESS_KEY are not set (see .env.example)" >&2
  exit 1
fi

sidecar="$("$DOCKER" compose -p "$PROJECT" ps -q litestream)"
if [[ -z "$sidecar" ]]; then
  echo "litestream is not running in compose project $PROJECT" >&2
  exit 1
fi
image="$("$DOCKER" inspect -f '{{.Config.Image}}' "$sidecar")"
# shellcheck disable=SC2016 # a Go template, not a shell expansion
network="$("$DOCKER" inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$sidecar" | awk '{print $1}')"

umask 077
scratch="$(mktemp -d "${TMPDIR:-/tmp}/career-os-drill.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT
# The one-off container runs as the app's UID, like the sidecar.
chmod 777 "$scratch"

# A one-off Litestream: Garage and the scratch directory only, never the
# live volume.
oneoff() {
  "$DOCKER" run --rm --network "$network" --user 65532:65532 \
    --read-only --cap-drop ALL --security-opt no-new-privileges:true \
    -e LITESTREAM_ACCESS_KEY_ID -e LITESTREAM_SECRET_ACCESS_KEY \
    -v "$scratch:/restore" \
    "$image" "$@" </dev/null
}

replica_url() {
  printf 's3://%s/%s?%s' "$BUCKET" "$1" "$S3_QUERY"
}

# Newest transaction id (hex) in the replica, empty when there is none.
replica_txid() {
  oneoff ltx -level all "$1" 2>/dev/null |
    awk 'NR > 1 && $3 ~ /^[0-9a-f]+$/ {print $3}' | sort | tail -n 1
}

# Forces a sync in the running sidecar and prints the live database's
# transaction id (16 hex digits), empty when the sidecar does not replicate it.
synced_txid() {
  local json txid
  json="$("$DOCKER" compose -p "$PROJECT" exec -T litestream \
    /usr/local/bin/litestream sync -socket /tmp/litestream.sock -wait -json "$1" </dev/null 2>/dev/null)" || return 0
  txid="$(printf '%s' "$json" | sed -n 's/^ *"txid": *\([0-9][0-9]*\).*/\1/p')"
  [[ -n "$txid" ]] && printf '%016x' "$txid"
}

listing="$("$DOCKER" compose -p "$PROJECT" exec -T app /app/career-os-api --list-dbs --paths)"
failed=0
count=0
while IFS=$'\t' read -r id kind path; do
  [[ -z "$id" ]] && continue
  if [[ ! "$id" =~ ^[A-Za-z0-9-]+$ || ! "$path" =~ ^[A-Za-z0-9./-]+$ || "$path" == *..* ]]; then
    echo "FAIL unexpected database line" >&2
    failed=1
    continue
  fi
  count=$((count + 1))
  db="$VOLUME_DIR/$path"
  label="$kind $id"

  want="$(synced_txid "$db")"
  if [[ -z "$want" ]]; then
    echo "FAIL $label: Litestream is not replicating $path"
    failed=1
    continue
  fi
  # Read back from Garage itself, not from the daemon's own view.
  have="$(replica_txid "$(replica_url "$path")")"
  if [[ -z "$have" ]]; then
    echo "FAIL $label: no replica in Garage ($path)"
    failed=1
    continue
  fi
  if [[ "$have" < "$want" ]]; then
    echo "FAIL $label: replica behind (replica $have, live $want)"
    failed=1
    continue
  fi

  out="$id.db"
  if ! oneoff restore -o "/restore/$out" "$(replica_url "$path")" >/dev/null 2>"$scratch/$id.err"; then
    echo "FAIL $label: restore failed: $(tail -n 1 "$scratch/$id.err")"
    failed=1
    continue
  fi
  result="$("$SQLITE" "$scratch/$out" 'PRAGMA integrity_check;')"
  if [[ "$result" != "ok" ]]; then
    echo "FAIL $label: integrity_check: $result"
    failed=1
    continue
  fi
  detail=""
  if [[ "$kind" != control ]]; then
    detail=", $("$SQLITE" "$scratch/$out" 'SELECT COUNT(*) FROM jobs;') jobs"
  fi
  echo "ok   $label: txid $have, $(wc -c <"$scratch/$out" | tr -d ' ') bytes$detail"
done <<<"$listing"

if ((count == 0)); then
  echo "FAIL no databases listed" >&2
  exit 1
fi
if ((failed)); then
  echo "restore drill FAILED" >&2
  exit 1
fi
echo "$(date -u +%FT%TZ) restore drill ok: $count databases"
