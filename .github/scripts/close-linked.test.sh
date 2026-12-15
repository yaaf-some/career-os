#!/usr/bin/env bash
# Tests close-linked.sh: which issue numbers a pull request body closes.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/close-linked.sh"
pass=0
fail=0

# expect <name> <expected numbers, space separated> <body>
expect() {
  local name="$1" want="$2" body="$3" got
  got="$(printf '%s\n' "$body" | bash "$script" numbers | tr '\n' ' ' | sed 's/ $//')"
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (wanted '$want', got '$got')"
  fi
}

expect "closes"                     "475"       "Closes #475"
expect "every keyword, any case"    "1 2 3 4 5 6 7 8 9" \
  "close #1, Closes #2, CLOSED #3, fix #4, fixes #5, Fixed #6, resolve #7, resolves #8, resolved #9"
expect "a colon after the keyword"  "12"        "Fixes: #12"
expect "mid-sentence"               "40"        "This PR fixes #40 and nothing else."
expect "sorted and unique"          "7 30"      $'Closes #30\nAlso closes #7 and closes #30'
expect "no keyword, no number"      ""          "See #475 and Brief: #440"
expect "another repository is out"  ""          "Closes other/repo#5"
expect "a word that only ends in fix" ""        "prefix #9 and unclosed #3"
expect "an empty body"              ""          ""

usage_rc=0
bash "$script" >/dev/null 2>&1 || usage_rc=$?
if [ "$usage_rc" -eq 2 ]; then pass=$((pass + 1)); echo "ok   no argument is a usage error"
else fail=$((fail + 1)); echo "FAIL no argument should exit 2 (got $usage_rc)"; fi

echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
