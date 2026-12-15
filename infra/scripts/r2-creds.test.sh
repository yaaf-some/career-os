#!/usr/bin/env bash
# The fake commands below are written in single quotes on purpose: they expand when they run.
# shellcheck disable=SC2016
# Tests r2-creds.sh with fake curl and aws on PATH. No network, no real token.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/r2-creds.sh"
pass=0
fail=0
ok() { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
bin="$tmp/bin"
mkdir -p "$bin"

# Fake curl: VERIFY_ACCOUNT / VERIFY_USER hold the JSON each verify endpoint returns
# ("" means the request fails).
printf '%s\n' '#!/usr/bin/env bash' \
  'url="${*: -1}"' \
  'case "$url" in' \
  '  */accounts/*/tokens/verify) body="${VERIFY_ACCOUNT:-}" ;;' \
  '  */user/tokens/verify) body="${VERIFY_USER:-}" ;;' \
  '  *) body="" ;;' \
  'esac' \
  '[ -n "$body" ] || exit 22' \
  'printf "%s" "$body"' > "$bin/curl"
# Fake aws: succeeds only for the key id in GOOD_KEY.
printf '%s\n' '#!/usr/bin/env bash' \
  '[ "${AWS_ACCESS_KEY_ID:-}" = "${GOOD_KEY:-}" ] && [ -n "${GOOD_KEY:-}" ]' > "$bin/aws"
chmod +x "$bin/curl" "$bin/aws"

acct="0123456789abcdef0123456789abcdef"
active='{"success":true,"result":{"id":"tok-id-1","status":"active"}}'
disabled='{"success":true,"result":{"id":"tok-id-1","status":"disabled"}}'
want_secret="$(printf '%s' 'the-token' | sha256sum | cut -d' ' -f1)"

# run <name> <want exit> <grep in GITHUB_ENV or "-"> [VAR=value ...]
run() {
  local name="$1" want="$2" grep_for="$3" envf out code
  shift 3
  envf="$tmp/env.$pass.$fail"
  : > "$envf"
  out="$(env -i PATH="$bin:/usr/bin:/bin" HOME="$tmp" GITHUB_ENV="$envf" \
    CLOUDFLARE_API_TOKEN=the-token CF_ACCOUNT_ID="$acct" "$@" bash "$script" 2>&1)"
  code=$?
  if [ "$code" != "$want" ]; then
    bad "$name (exit $code, want $want): $out"
  elif [ "$grep_for" != "-" ] && ! grep -qx -- "$grep_for" "$envf"; then
    bad "$name (GITHUB_ENV lacks $grep_for): $(cat "$envf")"
  elif [ "$want" = 0 ] && ! grep -q "::add-mask::" <<<"$out"; then
    bad "$name (values not masked)"
  else
    ok "$name"
  fi
}

run "account token: key id is the token id" 0 "AWS_ACCESS_KEY_ID=tok-id-1" \
  VERIFY_ACCOUNT="$active" GOOD_KEY=tok-id-1
run "account token: secret is sha256 of the token" 0 "AWS_SECRET_ACCESS_KEY=$want_secret" \
  VERIFY_ACCOUNT="$active" GOOD_KEY=tok-id-1
run "endpoint from the account id" 0 "AWS_ENDPOINT_URL_S3=https://$acct.r2.cloudflarestorage.com" \
  VERIFY_ACCOUNT="$active" GOOD_KEY=tok-id-1
run "user token: verified at /user" 0 "AWS_ACCESS_KEY_ID=tok-id-1" \
  VERIFY_USER="$active" GOOD_KEY=tok-id-1
run "token without R2: old pair used" 0 "AWS_ACCESS_KEY_ID=old-key" \
  VERIFY_ACCOUNT="$active" GOOD_KEY=old-key R2_FALLBACK_KEY_ID=old-key R2_FALLBACK_SECRET=old-secret
run "token without R2 and no old pair: fails closed" 1 "-" \
  VERIFY_ACCOUNT="$active" GOOD_KEY=nothing
run "disabled token, no old pair: fails closed" 1 "-" \
  VERIFY_ACCOUNT="$disabled" GOOD_KEY=tok-id-1
run "missing account id: fails closed" 1 "-" \
  CF_ACCOUNT_ID="" VERIFY_ACCOUNT="$active" GOOD_KEY=tok-id-1
run "account id that is not one: fails closed" 1 "-" \
  CF_ACCOUNT_ID="example.com" VERIFY_ACCOUNT="$active" GOOD_KEY=tok-id-1
run "empty token: fails closed" 1 "-" \
  CLOUDFLARE_API_TOKEN="" VERIFY_ACCOUNT="$active" GOOD_KEY=tok-id-1

echo "$pass passed, $fail failed"
[ "$fail" = 0 ]
