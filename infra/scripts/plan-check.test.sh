#!/usr/bin/env bash
# Tests plan-check.sh with fake plan JSON. No real plan, no secrets, no network.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
check="$here/plan-check.sh"
pass=0
fail=0

ok() { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

# expect <name> <expected changes line> <expect warning: yes|no> <plan json>
expect() {
  local name="$1" want="$2" warn="$3" plan="$4" summary out code
  summary="$(mktemp)"
  out="$(echo "$plan" | GITHUB_STEP_SUMMARY="$summary" bash "$check" 2> /dev/null)"
  code=$?
  if [ "$code" != 0 ]; then
    bad "$name (exit $code)"
  elif [ "$out" != "$want" ]; then
    # stdout goes straight into GITHUB_OUTPUT, so it must hold this one line and nothing else.
    bad "$name (expected $want, got: $out)"
  elif [ "$warn" = yes ] && ! grep -q "destroys or replaces" "$summary"; then
    bad "$name (no warning in the summary)"
  elif [ "$warn" = no ] && [ -s "$summary" ]; then
    bad "$name (unexpected summary text)"
  else
    ok "$name"
  fi
  rm -f "$summary"
}

none='{"resource_changes":[]}'
update='{"resource_changes":[{"address":"a.b","mode":"managed","change":{"actions":["update"]}}]}'
create='{"resource_changes":[{"address":"a.b","mode":"managed","change":{"actions":["create"]}}]}'
noop='{"resource_changes":[{"address":"a.b","mode":"managed","change":{"actions":["no-op"]}}]}'
read='{"resource_changes":[{"address":"data.a.b","mode":"data","change":{"actions":["read"]}}]}'
delete='{"resource_changes":[{"address":"a.b","mode":"managed","change":{"actions":["delete"]}}]}'
replace='{"resource_changes":[{"address":"a.b","mode":"managed","change":{"actions":["delete","create"]}}]}'
mixed='{"resource_changes":[{"address":"a.b","mode":"managed","change":{"actions":["update"]}},{"address":"x.y","mode":"managed","change":{"actions":["delete"]}}]}'

expect "empty plan changes nothing"        changes=false no  "$none"
expect "plan with no resource_changes"     changes=false no  "{}"
expect "no-op changes nothing"             changes=false no  "$noop"
expect "a data read changes nothing"       changes=false no  "$read"
expect "update is a change"                changes=true  no  "$update"
expect "create is a change"                changes=true  no  "$create"
expect "delete is a change, with warning"  changes=true  yes "$delete"
expect "replace is a change, with warning" changes=true  yes "$replace"
expect "one delete among updates warns"    changes=true  yes "$mixed"

# Never fails a plan, even with no summary file.
if echo "$delete" | GITHUB_STEP_SUMMARY="" bash "$check" > /dev/null 2>&1; then
  ok "a destroy never fails the run"
else
  bad "a destroy failed the run"
fi

# Values must never be printed.
leak='{"resource_changes":[{"address":"a.b","mode":"managed","change":{"actions":["delete"],"before":{"secret":"hunter2"}}}]}'
summary="$(mktemp)"
printed="$(echo "$leak" | GITHUB_STEP_SUMMARY="$summary" bash "$check" 2>&1 || true)"
if grep -q hunter2 <<< "$printed" || grep -q hunter2 "$summary"; then
  bad "a secret value was printed"
else
  ok "values are not printed"
fi
rm -f "$summary"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
