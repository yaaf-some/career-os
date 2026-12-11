#!/usr/bin/env bash
# Tests credential-check.sh with made-up inventories and facts. No network, no secrets.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
check="$here/credential-check.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
pass=0
fail=0

# expect <name> <expected exit> <inventory json> <facts json> [text the output must contain]
expect() {
  local name="$1" want="$2" inv="$3" facts="$4" needle="${5:-}" got out
  printf '%s' "$inv" > "$work/inv.json"
  printf '%s' "$facts" > "$work/facts.json"
  out="$(TODAY=2027-01-01 bash "$check" "$work/inv.json" "$work/facts.json")"
  got=$?
  if [ "$got" = "$want" ] && { [ -z "$needle" ] || [[ "$out" == *"$needle"* ]]; }; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (exit $got, wanted $want; output: $out)"
  fi
}

inv() { printf '{"warn_days":14,"credentials":[%s]}' "$1"; }
self='{"name":"plan","verify":"self","expires":"2027-06-01"}'
selfnull='{"name":"plan","verify":"self","expires":null}'
widget='{"name":"widget","verify":"access","match":"career-os-widget","expires":"2027-12-10"}'
operator='{"name":"operator","verify":"access","match":"career-os-operator","expires":"2027-02-20","max_days":60}'
declared='{"name":"deploy","verify":"declared","expires":"2027-01-10"}'
declarednull='{"name":"deploy","verify":"declared","expires":null}'
never='{"name":"passphrase","verify":"none","expires":"never"}'
tokens='{"self_expires":"2027-06-01T00:00:00Z","service_tokens":[{"name":"career-os-widget","expires_at":"2027-12-10T00:00:00Z"},{"name":"career-os-operator","expires_at":"2027-02-20T00:00:00Z"}]}'

expect "all fine"                          0 "$(inv "$self,$widget,$never")" "$tokens"
expect "never is skipped"                  0 "$(inv "$never")" '{"self_expires":null,"service_tokens":[]}'
expect "declared date within 14 days"      2 "$(inv "$declared")" "$tokens" "in 9 days"
expect "declared with no expiry"           2 "$(inv "$declarednull")" "$tokens" "no expiry is set"
expect "the plan token has no expiry"      2 "$(inv "$selfnull")" '{"self_expires":null,"service_tokens":[]}' "no expiry is set"
expect "inventory and Cloudflare differ"   2 "$(inv "$selfnull")" "$tokens" "Cloudflare says 2027-06-01"
expect "service token missing"             2 "$(inv "$widget")" '{"self_expires":null,"service_tokens":[]}' "not found in Cloudflare"
expect "operator within its max days"      0 "$(inv "$operator")" "$tokens"
expect "operator over its max days"        2 "$(inv "$operator")" '{"self_expires":null,"service_tokens":[{"name":"career-os-operator","expires_at":"2027-12-10T00:00:00Z"}]}' "the limit for it is 60"
expect "already expired"                   2 "$(inv '{"name":"old","verify":"declared","expires":"2026-12-01"}')" "$tokens" "expired on 2026-12-01"
expect "unreadable inventory fails"        1 "not json" "$tokens"
expect "unreadable facts fail"             1 "$(inv "$self")" "not json"

# The real inventory parses and every entry has the fields the check reads.
if jq -e '.warn_days and (.credentials | length > 0) and all(.credentials[]; .name and .verify and has("expires"))' "$here/../credentials.json" > /dev/null; then
  pass=$((pass + 1)); echo "ok   the real inventory is well formed"
else
  fail=$((fail + 1)); echo "FAIL the real inventory is well formed"
fi

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
