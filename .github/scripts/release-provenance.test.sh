#!/usr/bin/env bash
# Tests release-provenance.sh with made-up API answers. No network, no secrets.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/release-provenance.sh"
pass=0
fail=0

ok() { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

# expect_pr <name> <expected output, empty for a refusal> <sha> <pulls json>
expect_pr() {
  local name="$1" want="$2" sha="$3" json="$4" got rc
  got="$(printf '%s' "$json" | bash "$script" pr "$sha" 2> /dev/null)"
  rc=$?
  if [ -z "$want" ]; then
    if [ "$rc" -ne 0 ]; then ok "$name"; else bad "$name (expected refusal, got '$got')"; fi
  else
    if [ "$rc" -eq 0 ] && [ "$got" = "$want" ]; then ok "$name"; else bad "$name (expected '$want', got '$got' rc=$rc)"; fi
  fi
}


merged='[{"number":350,"merged_at":"2026-12-11T14:03:00Z","base":{"ref":"main"},"merge_commit_sha":"m1","head":{"sha":"h1"}}]'
expect_pr "merged PR to main is found"          "350 h1" m1 "$merged"
expect_pr "no PR at all is refused"             ""       m1 '[]'
expect_pr "an open PR is refused"               ""       m1 '[{"number":1,"merged_at":null,"base":{"ref":"main"},"merge_commit_sha":"m1","head":{"sha":"h1"}}]'
expect_pr "a PR to another branch is refused"   ""       m1 '[{"number":1,"merged_at":"x","base":{"ref":"dev"},"merge_commit_sha":"m1","head":{"sha":"h1"}}]'
expect_pr "a different merge commit is refused" ""       m2 "$merged"
expect_pr "two matching PRs are refused"        ""       m1 "[$(printf '%s' "$merged" | jq -c '.[0]'),$(printf '%s' "$merged" | jq -c '.[0] | .number = 9')]"

echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
