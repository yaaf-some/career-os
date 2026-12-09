#!/usr/bin/env bash
# Tests plan-gate.sh with fake plan JSON. No real plan, no secrets, no network.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
gate="$here/plan-gate.sh"
pass=0
fail=0

# expect <name> <expected exit> <event> <labels json> <plan json>
expect() {
  local name="$1" want="$2" event="$3" labels="$4" plan="$5" got
  echo "$plan" | EVENT="$event" PR_LABELS="$labels" GITHUB_STEP_SUMMARY="" bash "$gate" > /dev/null 2>&1
  got=$?
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1))
    echo "ok   $name"
  else
    fail=$((fail + 1))
    echo "FAIL $name (expected exit $want, got $got)"
  fi
}

none='{"resource_changes":[]}'
update='{"resource_changes":[{"address":"a.b","change":{"actions":["update"]}}]}'
create='{"resource_changes":[{"address":"a.b","change":{"actions":["create"]}}]}'
noop='{"resource_changes":[{"address":"a.b","change":{"actions":["no-op"]}}]}'
delete='{"resource_changes":[{"address":"a.b","change":{"actions":["delete"]}}]}'
replace='{"resource_changes":[{"address":"a.b","change":{"actions":["delete","create"]}}]}'
mixed='{"resource_changes":[{"address":"a.b","change":{"actions":["update"]}},{"address":"x.y","change":{"actions":["delete"]}}]}'

expect "empty plan passes"                  0 pull_request "[]" "$none"
expect "plan with no resource_changes"      0 pull_request "[]" "{}"
expect "update passes"                      0 pull_request "[]" "$update"
expect "create passes"                      0 pull_request "[]" "$create"
expect "no-op passes"                       0 pull_request "[]" "$noop"
expect "delete on a PR fails"               1 pull_request "[]" "$delete"
expect "replace on a PR fails"              1 pull_request "[]" "$replace"
expect "one delete among updates fails"     1 pull_request '["bug"]' "$mixed"
expect "label allows a delete"              0 pull_request '["bug","allow-destroy"]' "$delete"
expect "label allows a replace"             0 pull_request '["allow-destroy"]' "$replace"
expect "similar label does not allow"       1 pull_request '["allow-destroy-all"]' "$delete"
expect "null labels do not allow"           1 pull_request "null" "$delete"
expect "main does not block (owner gates)"  0 push "[]" "$delete"
expect "manual run does not block"          0 workflow_dispatch "[]" "$replace"

# Values must never be printed.
leak='{"resource_changes":[{"address":"a.b","change":{"actions":["delete"],"before":{"secret":"hunter2"}}}]}'
printed="$(echo "$leak" | EVENT=pull_request PR_LABELS="[]" GITHUB_STEP_SUMMARY="" bash "$gate" 2>&1 || true)"
if grep -q hunter2 <<< "$printed"; then
  fail=$((fail + 1))
  echo "FAIL a secret value was printed"
else
  pass=$((pass + 1))
  echo "ok   values are not printed"
fi

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
