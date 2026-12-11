#!/usr/bin/env bash
# Tests brief-risk.sh. No network.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/brief-risk.sh"
pass=0
fail=0

# check <name> <expected output> <command...> (stdin from $input)
check() {
  local name="$1" want="$2" got
  shift 2
  got="$(printf '%s' "${input:-}" | bash "$script" "$@" | tr '\n' ' ' | sed 's/ $//')"
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (wanted '$want', got '$got')"
  fi
}

input=$'### Goal\n\nMake the ring fill.\n\n### Done means\n\n- it fills\n\n### Expected risk\n\nmedium\n\n### Out of bounds\n\n_No response_\n'
check "reads the form's dropdown" "medium" expected
input=$'### Expected risk\n\nHigh\n'
check "any case" "high" expected
input=$'### Expected risk\n\n_No response_\n\n### Context\n\nlow\n'
check "no answer reads as nothing, not the next section" "" expected
input=$'Expected risk: low\n'
check "free text is not the form" "" expected
input=''
check "empty body" "" expected

input=$'Closes #12\nRefs #7 and fixes #12\nBrief: #40\nnot #99'
check "finds closing keywords and Brief, once each" "7 12 40" issues
input='No issue here, see PR #3'
check "a bare reference is not a brief" "" issues

input=''
check "riskier than the brief" "above" compare high medium
check "as expected" "ok" compare medium medium
check "safer than the brief" "ok" compare low high
check "no brief" "ok" compare high ""

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
