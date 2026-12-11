#!/usr/bin/env bash
# Tests access-logins.sh with made-up Access events. No network, no secrets; the
# addresses are from the documentation ranges (RFC 5737).
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
check="$here/access-logins.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
pass=0
fail=0

# expect <name> <expected exit> <events json> [text the output must contain] [text it must not contain]
expect() {
  local name="$1" want="$2" events="$3" needle="${4:-}" absent="${5:-}" got out
  printf '%s' "$events" > "$work/events.json"
  out="$(bash "$check" "$work/events.json" 2>&1)"
  got=$?
  if [ "$got" = "$want" ] && { [ -z "$needle" ] || [[ "$out" == *"$needle"* ]]; } && { [ -z "$absent" ] || [[ "$out" != *"$absent"* ]]; }; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (exit $got, wanted $want; output: $out)"
  fi
}

ev() { printf '{"connection":"%s","allowed":%s,"ip_address":"%s","user_email":"owner@example.com","ray_id":"0123456789abcdef"}' "$1" "$2" "$3"; }
owner_ok="$(ev onetimepin true 192.0.2.10)"
owner_no="$(ev onetimepin false 192.0.2.99)"
token_ok="$(ev nonidentity true 198.51.100.1)"
token_no="$(ev nonidentity false 198.51.100.2)"
rep() { local n="$1" item="$2" out="" i; for ((i = 0; i < n; i++)); do out+="${out:+,}$item"; done; printf '%s' "$out"; }

expect "a quiet day"                        0 "[$owner_ok,$owner_ok,$token_ok,$token_no]" "Nothing unusual."
expect "an empty day"                       0 "[]" "| Owner logins | 0 | 0 |"
expect "counts both kinds"                  0 "[$owner_ok,$(rep 4 "$token_ok"),$token_no]" "| Service tokens | 4 | 1 |"
expect "refused owner logins"               2 "[$(rep 3 "$owner_no")]" "Refused owner logins:** 3"
expect "two refusals are not yet an alert"  0 "[$(rep 2 "$owner_no")]"
expect "many addresses"                     2 "[$(ev onetimepin true 192.0.2.1),$(ev onetimepin true 192.0.2.2),$(ev onetimepin true 192.0.2.3),$(ev onetimepin true 192.0.2.4)]" "4 different addresses"
expect "the same address many times"        0 "[$(rep 9 "$owner_ok")]"
expect "another identity provider"          2 "[$(ev github true 192.0.2.10)]" "another identity provider:** 1"
expect "refused service tokens"             2 "[$(rep 5 "$token_no")]" "Refused service-token requests:** 5"
expect "never prints an address"            2 "[$(rep 3 "$owner_no")]" "" "192.0.2"
expect "never prints an email or ray id"    2 "[$(rep 3 "$owner_no")]" "" "example.com"
expect "never prints a ray id"              2 "[$(rep 3 "$owner_no")]" "" "0123456789abcdef"
expect "not an array"                       1 '{"result":[]}'
expect "not JSON"                           1 'nope'

printf '%s\n' "[$(rep 2 "$owner_no")]" > "$work/two.json"
if ACCESS_ALERT_DENIED=2 bash "$check" "$work/two.json" > /dev/null; then
  fail=$((fail + 1)); echo "FAIL a lower threshold from the environment"
else
  pass=$((pass + 1)); echo "ok   a lower threshold from the environment"
fi
if ACCESS_IDPS=onetimepin,github bash "$check" <(printf '[%s]' "$(ev github true 192.0.2.10)") > /dev/null; then
  pass=$((pass + 1)); echo "ok   a second identity provider can be allowed"
else
  fail=$((fail + 1)); echo "FAIL a second identity provider can be allowed"
fi
if ACCESS_ALERT_DENIED=x bash "$check" "$work/two.json" > /dev/null 2>&1; [ $? = 1 ]; then
  pass=$((pass + 1)); echo "ok   a threshold that is not a number"
else
  fail=$((fail + 1)); echo "FAIL a threshold that is not a number"
fi

echo "passed $pass, failed $fail"
[ "$fail" = 0 ]
