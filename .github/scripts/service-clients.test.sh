#!/usr/bin/env bash
# Tests service-clients.sh with sample Cloudflare Access service-token payloads.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/service-clients.sh"
pass=0
fail=0

ok() { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

out="$(bash "$script" <<< '{"result":[{"name":"career-os-widget","client_id":"wid.access"},{"name":"career-os-operator","client_id":"op.access"},{"name":"career-os-deploy-token","client_id":"dep.access"},{"name":"stray","client_id":"stray.access"}]}')"
if [ "$out" = '{"wid.access":"widget","op.access":"operator"}' ]; then
  ok "maps widget and operator only"
else
  bad "maps widget and operator only (got $out)"
fi

empty="$(bash "$script" <<< '{"result":[]}')"
if [ "$empty" = '{}' ]; then
  ok "empty list yields {}"
else
  bad "empty list yields {} (got $empty)"
fi

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
