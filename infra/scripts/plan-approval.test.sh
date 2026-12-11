#!/usr/bin/env bash
# Tests plan-approval.sh with fake plan JSON and made-up statuses. No secrets, no network.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/plan-approval.sh"
pass=0
fail=0

check() {  # check <name> <command...>: passes when the command succeeds
  local name="$1"
  shift
  if "$@"; then pass=$((pass + 1)); echo "ok   $name"; else fail=$((fail + 1)); echo "FAIL $name"; fi
}
refuses() { ! "$@"; }
fp() { bash "$script" fingerprint <<<"$1"; }

a='{"resource_changes":[{"address":"x.a","mode":"managed","change":{"actions":["update"],"before":{"v":1},"after":{"v":2},"after_unknown":{}}},{"address":"x.b","mode":"managed","change":{"actions":["no-op"],"before":{},"after":{}}}]}'
a_reordered='{"resource_changes":[{"address":"x.b","mode":"managed","change":{"after":{},"before":{},"actions":["no-op"]}},{"mode":"managed","address":"x.a","change":{"after_unknown":{},"after":{"v":2},"before":{"v":1},"actions":["update"]}}],"timestamp":"other"}'
b='{"resource_changes":[{"address":"x.a","mode":"managed","change":{"actions":["update"],"before":{"v":1},"after":{"v":3},"after_unknown":{}}}]}'
c='{"resource_changes":[{"address":"x.a","mode":"managed","change":{"actions":["update"],"before":{"v":1},"after":{"v":2},"after_unknown":{}}},{"address":"x.c","mode":"managed","change":{"actions":["create"],"before":null,"after":{},"after_unknown":{}}}]}'
noop='{"resource_changes":[{"address":"x.b","mode":"managed","change":{"actions":["no-op"]}},{"address":"data.y","mode":"data","change":{"actions":["read"]}}]}'

fa="$(fp "$a")"
check "order, no-ops and other fields don't change the fingerprint" [ "$(fp "$a_reordered")" = "$fa" ]
check "a different value changes it" [ "$(fp "$b")" != "$fa" ]
check "an extra change changes it" [ "$(fp "$c")" != "$fa" ]
check "no-ops and data reads are empty" [ "$(fp "$noop")" = empty ]
check "no resource_changes is empty" [ "$(fp '{}')" = empty ]
check "fingerprint is a sha256" grep -Eq '^[0-9a-f]{64}$' <<<"$fa"
check "record writes plan=<fp>" [ "$(bash "$script" record "$fa")" = "plan=$fa" ]

ctx="$(bash "$script" context)"
statuses() {  # statuses <creator> <description> <created_at> [state]
  jq -n --arg ctx "$ctx" --arg c "$1" --arg d "$2" --arg t "$3" --arg s "${4:-success}" \
    '[{context: "other", state: "success", creator: {login: $c}, description: $d, created_at: $t},
      {context: $ctx, state: $s, creator: {login: $c}, description: $d, created_at: $t}]'
}
matches() { bash "$script" match "$2" "github-actions[bot]" "$3" <<<"$1"; }  # matches <statuses> <fp> <approved-at>
check "matches a plan recorded before the approval" matches "$(statuses 'github-actions[bot]' "plan=$fa" 2026-12-11T10:00:00Z)" "$fa" 2026-12-11T11:00:00Z
check "matches at the same second" matches "$(statuses 'github-actions[bot]' "plan=$fa" 2026-12-11T10:00:00Z)" "$fa" 2026-12-11T10:00:00Z
check "refuses a plan recorded after the approval" refuses matches "$(statuses 'github-actions[bot]' "plan=$fa" 2026-12-11T12:00:00Z)" "$fa" 2026-12-11T11:00:00Z
check "refuses another creator" refuses matches "$(statuses 'some-app[bot]' "plan=$fa" 2026-12-11T10:00:00Z)" "$fa" 2026-12-11T11:00:00Z
check "refuses a different plan" refuses matches "$(statuses 'github-actions[bot]' "plan=$(fp "$b")" 2026-12-11T10:00:00Z)" "$fa" 2026-12-11T11:00:00Z
check "refuses a failed status" refuses matches "$(statuses 'github-actions[bot]' "plan=$fa" 2026-12-11T10:00:00Z failure)" "$fa" 2026-12-11T11:00:00Z
check "never matches empty" refuses matches "$(statuses 'github-actions[bot]' "plan=empty" 2026-12-11T10:00:00Z)" empty 2026-12-11T11:00:00Z
check "refuses no statuses" refuses matches '[]' "$fa" 2026-12-11T11:00:00Z

echo "$pass passed, $fail failed"
[ "$fail" = 0 ]
