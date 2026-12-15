#!/usr/bin/env bash
# R2 keys for the state bucket, computed from the job's own Cloudflare API token, so no
# separate R2 key pair is stored anywhere (ADR-047). Cloudflare documents the mapping
# (R2 > API > Tokens, "Get S3 API credentials from an API token"):
#   Access Key ID      = the token's id (from the token verify endpoint)
#   Secret Access Key  = the SHA-256 hex of the token value
# The token needs R2 object read and write on the state bucket (Workers R2 Storage).
# Writes masked AWS_* values, the endpoint and region to $GITHUB_ENV for `tofu init` and
# the aws CLI. Fails closed with a plain reason when the keys do not open the bucket.
#
# Migration only (removed with the passphrase, ADR-047): when the computed keys cannot list
# the bucket and the old pair is given (R2_FALLBACK_KEY_ID, R2_FALLBACK_SECRET), it uses the
# old pair and warns, so a token still without the R2 permission breaks nothing.
#
# Needs: CLOUDFLARE_API_TOKEN, CF_ACCOUNT_ID, GITHUB_ENV, curl, jq, sha256sum, aws.
set -euo pipefail

bucket="${STATE_BUCKET:-career-os-tfstate}"
token="${CLOUDFLARE_API_TOKEN:-}"
account="${CF_ACCOUNT_ID:-}"
: "${GITHUB_ENV:?GITHUB_ENV is not set}"

if [ -z "$token" ]; then
  echo "::error::CLOUDFLARE_API_TOKEN is empty: this job's environment has no Cloudflare token."
  exit 1
fi
if ! [[ "$account" =~ ^[0-9a-f]{32}$ ]]; then
  echo "::error::CF_ACCOUNT_ID is missing or not an account ID. Set the repository variable CF_ACCOUNT_ID (Settings > Secrets and variables > Actions > Variables)."
  exit 1
fi
endpoint="https://${account}.r2.cloudflarestorage.com"

# The token's id. Account-owned tokens verify at the account; user tokens at /user.
verify() {
  curl -fsS -H "Authorization: Bearer ${token}" "https://api.cloudflare.com/client/v4/$1" 2> /dev/null \
    | jq -r 'select(.success == true and .result.status == "active") | .result.id // empty' 2> /dev/null
}
id="$(verify "accounts/${account}/tokens/verify" || true)"
[ -n "$id" ] || id="$(verify "user/tokens/verify" || true)"

key_id=""
secret=""
if [ -n "$id" ]; then
  key_id="$id"
  secret="$(printf '%s' "$token" | sha256sum | cut -d' ' -f1)"
  echo "::add-mask::$key_id"
  echo "::add-mask::$secret"
else
  echo "::warning::Cloudflare did not verify this job's token as active, so no R2 keys could be computed from it."
fi

# Can these keys list the state bucket? (Read is enough to prove the keys; the lock and the
# plan upload need write, which the same permission gives.)
opens() {
  AWS_ACCESS_KEY_ID="$1" AWS_SECRET_ACCESS_KEY="$2" AWS_REGION=auto \
    aws s3api list-objects-v2 --bucket "$bucket" --prefix infra/ --max-keys 1 \
    --endpoint-url "$endpoint" > /dev/null 2>&1
}

source_used=""
if [ -n "$key_id" ] && opens "$key_id" "$secret"; then
  source_used="token"
elif [ -n "${R2_FALLBACK_KEY_ID:-}" ] && [ -n "${R2_FALLBACK_SECRET:-}" ] \
  && opens "$R2_FALLBACK_KEY_ID" "$R2_FALLBACK_SECRET"; then
  key_id="$R2_FALLBACK_KEY_ID"
  secret="$R2_FALLBACK_SECRET"
  source_used="old R2 key pair"
  echo "::warning::This job's Cloudflare token cannot open the state bucket yet, so the old R2 key pair was used. Give the token Workers R2 Storage Edit (docs/runbooks/secrets.md)."
else
  echo "::error::No R2 keys open the state bucket $bucket. Give this job's Cloudflare token Workers R2 Storage Edit (docs/runbooks/secrets.md). Nothing was read or changed."
  exit 1
fi

{
  echo "AWS_ACCESS_KEY_ID=$key_id"
  echo "AWS_SECRET_ACCESS_KEY=$secret"
  echo "AWS_ENDPOINT_URL_S3=$endpoint"
  echo "AWS_REGION=auto"
  echo "STATE_BUCKET=$bucket"
} >> "$GITHUB_ENV"
echo "R2 keys for $bucket: from the $source_used."
