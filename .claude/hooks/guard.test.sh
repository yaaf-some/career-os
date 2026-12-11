#!/usr/bin/env bash
# Tests guard.sh with made-up hook payloads. No network: merge checks use GUARD_FAKE_LABELS,
# and risk:high merges also GUARD_FAKE_PR (author, head, owner's review, check results).
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
guard="$here/guard.sh"
pass=0
fail=0

payload() { python3 -c 'import json,sys; print(json.dumps({"tool_name":"Bash","tool_input":{"command":sys.argv[1]}}))' "$1"; }

# expect <name> <allow|deny> <command> [labels for a merge check] [PR state as JSON]
expect() {
  local name="$1" want="$2" cmd="$3" labels="${4-}" pr="${5-}" out got
  if [ $# -ge 4 ]; then
    out="$(payload "$cmd" | GUARD_FAKE_LABELS="$labels" GUARD_FAKE_PR="$pr" bash "$guard")"
  else
    out="$(payload "$cmd" | bash "$guard")"
  fi
  if [[ "$out" == *'"deny"'* ]]; then got=deny; else got=allow; fi
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (wanted $want, got $got: $out)"
  fi
}

# Ordinary work stays allowed.
expect "status"                           allow "git status"
expect "push a branch"                    allow "git push -u origin platform/x"
expect "push with negotiate"              allow "git -C /repo -c push.negotiate=true push -u origin feat/x"
expect "dry-run bundle"                   allow "cd worker && npx wrangler deploy --dry-run --outdir dist"
expect "local migrations"                 allow "npx wrangler d1 migrations apply career-os --local"
expect "tofu fmt and validate"            allow "tofu fmt -check && tofu validate"
expect "read a PR"                        allow "gh api repos/o/r/pulls/12"
expect "read rulesets"                    allow "gh api repos/o/r/rulesets"
expect "read .env.example"                allow "cat .env.example"

# Git
expect "push to main"                     deny  "git push origin main"
expect "push to main with -C"             deny  "git -C . push origin main"
expect "push HEAD:main"                   deny  "git push origin HEAD:main"
expect "force push"                       deny  "git push --force origin feat/x"
expect "force push short"                 deny  "git push -f origin feat/x"
expect "force with lease"                 deny  "git push --force-with-lease origin feat/x"
expect "plus refspec"                     deny  "git push origin +feat/x"

# Production and data
expect "wrangler deploy"                  deny  "npx wrangler deploy"
expect "versions deploy"                  deny  "npx wrangler versions deploy abc@100% --yes"
expect "versions upload"                  deny  "npx wrangler versions upload"
expect "rollback"                         deny  "npx wrangler rollback --yes"
expect "remote d1 execute"                deny  "npx wrangler d1 execute career-os --remote --command 'DELETE FROM jobs'"
expect "remote migrations"                deny  "npx wrangler d1 migrations apply career-os --remote"
expect "time travel restore"              deny  "npx wrangler d1 time-travel restore career-os --bookmark=x --remote"
expect "d1 delete"                        deny  "npx wrangler d1 delete career-os"
expect "secret put"                       deny  "echo x | npx wrangler secret put ALLOWED_EMAIL"
expect "gh secret set"                    deny  "gh secret set CLOUDFLARE_API_TOKEN"
expect "gh variable set"                  deny  "gh variable set CF_BOOTSTRAPPED --body false"
expect "tofu apply"                       deny  "cd infra && tofu apply -auto-approve"
expect "terraform destroy"                deny  "terraform destroy"
expect "state rm"                         deny  "tofu state rm cloudflare_zero_trust_access_application.app"

# The repository's own controls
expect "approve a deployment"             deny  "gh api -X POST repos/o/r/actions/runs/1/pending_deployments -f state=approved"
expect "delete a ruleset"                 deny  "gh api -X DELETE repos/o/r/rulesets/5"
expect "edit an environment"              deny  "gh api repos/o/r/environments/production-approval -X PUT --input e.json"
expect "branch protection"                deny  "gh api --method DELETE repos/o/r/branches/main/protection"

# Local damage and secrets
expect "rm -rf home"                      deny  "rm -rf ~"
expect "cat .env"                         deny  "cat .env"

# Merging: risk label decides.
expect "merge low"                        allow "gh api -X PUT repos/o/r/pulls/12/merge -f merge_method=squash" "risk:low"
expect "merge medium"                     allow "gh api -X PUT repos/o/r/pulls/12/merge -f merge_method=squash" "bug,risk:medium"
# risk:high: only the App's PR, approved by the owner at its latest commit, with both gates green.
head=1111111111111111111111111111111111111111
old=2222222222222222222222222222222222222222
merge_high="gh api -X PUT repos/o/r/pulls/12/merge -f merge_method=squash -f sha=$head"
state() { printf '{"author":"%s","head":"%s","review":%s,"checks":{"CI Gate":"%s","Risk Gate":"%s"}}' "$@"; }
approved="$(state 'career-os-agent-ys[bot]' "$head" "[\"APPROVED\",\"$head\"]" success success)"
expect "merge high, approved and green"   allow "$merge_high" "risk:high" "$approved"
expect "merge high, no pinned sha"        deny  "gh api -X PUT repos/o/r/pulls/12/merge -f merge_method=squash" "risk:high" "$approved"
expect "merge high, state unreadable"     deny  "$merge_high" "risk:high" ""
expect "merge high, owner's own PR"       deny  "$merge_high" "risk:high" "$(state o "$head" "[\"APPROVED\",\"$head\"]" success success)"
expect "merge high, no approval"          deny  "$merge_high" "risk:high" "$(state 'career-os-agent-ys[bot]' "$head" null success failure)"
expect "merge high, approved older commit" deny "$merge_high" "risk:high" "$(state 'career-os-agent-ys[bot]' "$head" "[\"APPROVED\",\"$old\"]" success failure)"
expect "merge high, changes requested"    deny  "$merge_high" "risk:high" "$(state 'career-os-agent-ys[bot]' "$head" "[\"CHANGES_REQUESTED\",\"$head\"]" success failure)"
expect "merge high, Risk Gate not green"  deny  "$merge_high" "risk:high" "$(state 'career-os-agent-ys[bot]' "$head" "[\"APPROVED\",\"$head\"]" success "")"
expect "merge high, CI Gate failed"       deny  "$merge_high" "risk:high" "$(state 'career-os-agent-ys[bot]' "$head" "[\"APPROVED\",\"$head\"]" failure success)"
expect "merge high, pinned an old commit" deny  "gh api -X PUT repos/o/r/pulls/12/merge -f merge_method=squash -f sha=$old" "risk:high" "$approved"
expect "merge unlabelled"                 deny  "gh api -X PUT repos/o/r/pulls/12/merge -f merge_method=squash" ""
expect "merge with a variable number"     deny  "gh api -X PUT repos/o/r/pulls/\$N/merge -f merge_method=squash" "risk:low"
expect "gh pr merge"                      deny  "gh pr merge 12 --squash"

# Auto-merge (ADR-031): only while main requires both gates.
# expect_auto <name> <allow|deny> <command> <main's required checks, comma-separated>
expect_auto() {
  local name="$1" want="$2" cmd="$3" required="$4" out got
  out="$(payload "$cmd" | GUARD_FAKE_REQUIRED="$required" bash "$guard")"
  if [[ "$out" == *'"deny"'* ]]; then got=deny; else got=allow; fi
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (wanted $want, got $got: $out)"
  fi
}
auto_on="gh api -X PUT repos/o/r/pulls/12/ccr/auto_merge -f merge_method=squash"
expect_auto "auto-merge, both gates required" allow "$auto_on" "CI Gate,Risk Gate"
expect_auto "auto-merge, only CI Gate"        deny  "$auto_on" "CI Gate"
expect_auto "auto-merge, rules unreadable"    deny  "$auto_on" ""
expect_auto "auto-merge off"                  allow "gh api -X DELETE repos/o/r/pulls/12/ccr/auto_merge" "CI Gate"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
