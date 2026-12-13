#!/usr/bin/env bash
# Tests ruleset.sh with made-up rules and settings. No network.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/ruleset.sh"
committed="$here/../rulesets/main.json"
pass=0
fail=0

ok() { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

# expect <name> <0|1> <input json> <args...>
expect() {
  local name="$1" want="$2" json="$3" rc
  shift 3
  printf '%s' "$json" | bash "$script" "$@" > /dev/null 2>&1
  rc=$?
  if [ "$rc" -eq "$want" ]; then ok "$name"; else bad "$name (wanted exit $want, got $rc)"; fi
}

pr() { printf '{"type":"pull_request","parameters":{"require_code_owner_review":%s,"required_approving_review_count":0,"allowed_merge_methods":["squash"]}}' "$1"; }
checks() { printf '{"type":"required_status_checks","parameters":{"strict_required_status_checks_policy":false,"required_status_checks":[%s]}}' "$1"; }
ci='{"context":"CI Gate","integration_id":15368}'
other='{"context":"Other","integration_id":1}'

good="[{\"type\":\"deletion\"},$(pr true),$(checks "$ci")]"
expect "ready: CI Gate and code owners"      0 "$good" ready
expect "ready: no code-owner review"         1 "[$(pr false),$(checks "$ci")]" ready
expect "ready: no CI Gate"                   1 "[$(pr true),$(checks "$other")]" ready
expect "ready: no pull request rule"         1 "[$(checks "$ci")]" ready
expect "ready: empty rules"                  1 '[]' ready

# drift against a small committed ruleset
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
printf '{"rules":[{"type":"deletion"},{"type":"pull_request","parameters":{"require_code_owner_review":true,"required_approving_review_count":0}},{"type":"required_status_checks","parameters":{"required_status_checks":[%s,%s]}}]}' "$ci" "$other" > "$tmp"
live_ok="[{\"type\":\"required_status_checks\",\"parameters\":{\"strict_required_status_checks_policy\":false,\"required_status_checks\":[$other,$ci]}},$(pr true),{\"type\":\"deletion\"}]"
expect "drift: same rules, other order, extra GitHub fields" 0 "$live_ok" drift "$tmp"
expect "drift: a rule is missing"            1 "[$(pr true),$(checks "$ci,$other")]" drift "$tmp"
expect "drift: code-owner review turned off" 1 "[{\"type\":\"deletion\"},$(pr false),$(checks "$ci,$other")]" drift "$tmp"
expect "drift: a required check is gone"     1 "[{\"type\":\"deletion\"},$(pr true),$(checks "$ci")]" drift "$tmp"
expect "drift: an extra rule appeared"       1 "[{\"type\":\"deletion\"},{\"type\":\"update\"},$(pr true),$(checks "$ci,$other")]" drift "$tmp"

# the real committed ruleset is internally ready
real_live="$(jq -c '[.rules[] | if .parameters == null then . else . end]' "$committed")"
expect "committed ruleset passes ready"      0 "$real_live" ready
expect "committed ruleset matches itself"    0 "$real_live" drift "$committed"

# settings
printf '{"allow_auto_merge":true,"delete_branch_on_merge":true}' > "$tmp"
expect "settings: match, extra live fields ignored" 0 '{"allow_auto_merge":true,"delete_branch_on_merge":true,"name":"x"}' settings "$tmp"
expect "settings: auto-merge off"            1 '{"allow_auto_merge":false,"delete_branch_on_merge":true}' settings "$tmp"
expect "settings: unreadable field is not drift" 0 '{"allow_auto_merge":true}' settings "$tmp"

expect "verdict: protected and blocked"      0 '' verdict protected blocked
expect "verdict: protected but clean fails"  1 '' verdict protected clean
expect "verdict: protected but unknown fails" 1 '' verdict protected unknown
expect "verdict: open and clean"             0 '' verdict open clean
expect "verdict: open but blocked fails"     1 '' verdict open blocked
expect "verdict: open and unstable passes"   0 '' verdict open unstable
expect "verdict: bad kind"                   2 '' verdict other clean

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
