#!/usr/bin/env bash
# Tests service-clients.sh with fake API responses. No network, no real IDs.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/service-clients.sh"
pass=0
fail=0

# expect <name> <want exit> <want output or "-"> <input>
expect() {
  local name="$1" want="$2" out_want="$3" input="$4" out code
  out="$(printf '%s' "$input" | bash "$script" 2> /dev/null)"
  code=$?
  [ "$code" = 0 ] || code=1  # any failure counts as a failure
  if [ "$code" != "$want" ]; then
    fail=$((fail + 1)); echo "FAIL $name (exit $code, want $want)"
  elif [ "$out_want" != "-" ] && [ "$out" != "$out_want" ]; then
    fail=$((fail + 1)); echo "FAIL $name (got $out, want $out_want)"
  else
    pass=$((pass + 1)); echo "ok   $name"
  fi
}

both='{"success":true,"result":[{"name":"career-os-widget","client_id":"w.access"},{"name":"career-os-operator","client_id":"o.access"},{"name":"career-os-deploy-token","client_id":"d.access"},{"name":"someone-else","client_id":"x.access"}]}'
expect "widget and operator by name" 0 '{"w.access":"widget","o.access":"operator"}' "$both"
expect "other tokens get no role" 0 '{}' '{"success":true,"result":[{"name":"career-os-deploy-token","client_id":"d.access"},{"name":"career-os-widget-old","client_id":"y.access"}]}'
expect "no tokens gives an empty map" 0 '{}' '{"success":true,"result":[]}'
expect "a token with no client id is skipped" 0 '{"o.access":"operator"}' '{"success":true,"result":[{"name":"career-os-widget"},{"name":"career-os-operator","client_id":"o.access"}]}'
expect "a failed response fails" 1 - '{"success":false,"errors":[{"code":10000}]}'
expect "not JSON fails" 1 - 'Forbidden'

echo "$pass passed, $fail failed"
[ "$fail" = 0 ]
