#!/usr/bin/env bash
# One-time (and safe to repeat) setup of the local Garage S3 used by
# Litestream/Garage backups.
#
#   docker compose -p career-os up -d garage
#   scripts/garage-init.sh
#   docker compose -p career-os up -d
#
# Assigns the single-node layout, creates the career-os-litestream bucket,
# imports the Litestream key from .env and gives it read/write on that bucket
# only. Each step is skipped when it is already done. Secrets come from the
# environment or .env and are never printed.
set -euo pipefail

cd "$(dirname "$0")/.."

PROJECT="${CAREER_OS_COMPOSE_PROJECT:-career-os}"
DOCKER="${DOCKER:-docker}"
BUCKET="career-os-litestream"
KEY_NAME="litestream"
CAPACITY="${GARAGE_CAPACITY:-20G}"

# Read the key from .env unless it is already in the environment.
env_value() {
  local name="$1" value="${!1:-}"
  if [[ -z "$value" && -f .env ]]; then
    value="$(sed -n "s/^${name}=//p" .env | tail -n 1)"
  fi
  printf '%s' "$value"
}

key_id="$(env_value LITESTREAM_ACCESS_KEY_ID)"
secret="$(env_value LITESTREAM_SECRET_ACCESS_KEY)"
if [[ -z "$(env_value GARAGE_RPC_SECRET)" ]]; then
  echo "GARAGE_RPC_SECRET is not set (see .env.example)" >&2
  exit 1
fi
if [[ ! "$key_id" =~ ^GK[0-9a-f]{24}$ ]]; then
  echo "LITESTREAM_ACCESS_KEY_ID must be GK followed by 24 hex characters (see .env.example)" >&2
  exit 1
fi
if [[ ! "$secret" =~ ^[0-9a-f]{64}$ ]]; then
  echo "LITESTREAM_SECRET_ACCESS_KEY must be 64 hex characters (see .env.example)" >&2
  exit 1
fi

garage() {
  "$DOCKER" compose -p "$PROJECT" exec -T -e RUST_LOG=warn garage /garage "$@"
}

node="$(garage node id -q | cut -d@ -f1)"
if [[ -z "$node" ]]; then
  echo "garage is not running in compose project $PROJECT" >&2
  exit 1
fi

if garage layout show 2>/dev/null | grep -q "${node:0:16}"; then
  echo "layout: already assigned"
else
  garage layout assign -z local -c "$CAPACITY" "$node" >/dev/null
  version="$(garage layout show | sed -n 's/.*--version \([0-9]*\).*/\1/p' | head -n 1)"
  garage layout apply --version "${version:-1}" >/dev/null
  echo "layout: assigned ($CAPACITY)"
fi

if garage bucket info "$BUCKET" >/dev/null 2>&1; then
  echo "bucket: $BUCKET exists"
else
  garage bucket create "$BUCKET" >/dev/null
  echo "bucket: $BUCKET created"
fi

if garage key info "$key_id" >/dev/null 2>&1; then
  echo "key: already imported"
else
  garage key import --yes -n "$KEY_NAME" "$key_id" "$secret" >/dev/null
  echo "key: imported"
fi

garage bucket allow --read --write "$BUCKET" --key "$key_id" >/dev/null
echo "key: read/write on $BUCKET"
