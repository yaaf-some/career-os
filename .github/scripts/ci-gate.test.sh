#!/usr/bin/env bash
# Exercise the actual inline CI Gate with success, skip and failure receipts.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
workflow="$here/../workflows/ci.yml"
gate="$(awk '
  /^  ci-gate:$/ { found=1; next }
  found && /^        run: \|$/ { body=1; next }
  body && /^          / { print substr($0, 11); next }
  body { exit }
' "$workflow")"
[ -n "$gate" ] || { echo "FAIL could not read CI Gate"; exit 1; }

d1_gate="$(awk '
  /^      - name: Require real D1 acceptance result$/ { found=1; next }
  found && /^        run: \|$/ { body=1; next }
  body && /^          / { print substr($0, 11); next }
  body { exit }
' "$workflow")"
[ -n "$d1_gate" ] || { echo "FAIL could not read D1 receipt gate"; exit 1; }


healthy=(
  CHANGES_RESULT=success SECURITY_RESULT=success CHECK_RESULT=success
  EXP_LINT=false R_LINT=skipped EXP_WEB=false R_WEB=skipped
  EXP_WORKER=false R_WORKER=skipped EXP_E2E=false E2E_MODE=skip
  R_E2E=skipped R_E2E_SMOKE=skipped EXP_ASSETS=false R_ASSETS=skipped
  EXP_STATEFUL=false R_STATEFUL=skipped
)

expect() {
  local name="$1" want="$2" diagnostic="$3" result=0 out
  shift 3
  out="$(env "${healthy[@]}" "$@" bash -c "$gate" 2>&1)" || result=$?
  if [ "$result" -ne "$want" ] || [[ "$out" != *"$diagnostic"* ]]; then
    printf 'FAIL %s (expected exit %s; received %s)\n%s\n' "$name" "$want" "$result" "$out"
    exit 1
  fi
  echo "ok   $name"
}

expect 'docs-only skip' 0 'ok   lane=stateful expected=false result=skipped'
expect 'worker (D1) and stateful success' 0 'ok   lane=stateful expected=true result=success' \
  EXP_WORKER=true R_WORKER=success EXP_STATEFUL=true R_STATEFUL=success
expect 'web and stateful success' 0 'ok   lane=stateful expected=true result=success' \
  EXP_WEB=true R_WEB=success EXP_STATEFUL=true R_STATEFUL=success \
  EXP_E2E=true E2E_MODE=full R_E2E=success

for denied in failure skipped cancelled; do
  expect "required worker/D1 lane $denied" 1 "FAIL lane=worker expected=true result=$denied" \
    EXP_WORKER=true "R_WORKER=$denied" EXP_STATEFUL=true R_STATEFUL=success
  expect "required stateful lane $denied" 1 "FAIL lane=stateful expected=true result=$denied" \
    EXP_WORKER=true R_WORKER=success EXP_STATEFUL=true "R_STATEFUL=$denied"
done
expect 'unexpected stateful execution' 1 'FAIL lane=stateful expected=false result=success' R_STATEFUL=success
expect 'missing stateful expectation' 1 'FAIL lane=stateful expected= result=skipped' EXP_STATEFUL=
expect 'missing stateful result' 1 'FAIL lane=stateful expected=true result=' EXP_STATEFUL=true R_STATEFUL=

env D1_RESULT=success bash -c "$d1_gate"
echo 'ok   D1 step success'
for denied in failure skipped cancelled ''; do
  result=0
  out="$(env D1_RESULT="$denied" bash -c "$d1_gate" 2>&1)" || result=$?
  if [ "$result" -ne 1 ] || [[ "$out" != *"FAIL D1 acceptance result=$denied"* ]]; then
    printf 'FAIL D1 step unexpectedly accepted %s (exit %s)\n%s\n' "$denied" "$result" "$out"
    exit 1
  fi
  echo "ok   D1 step denied ${denied:-missing}"
done
