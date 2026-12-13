#!/usr/bin/env bash
# Tests guard.sh with made-up hook payloads. No network.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
guard="$here/guard.sh"
pass=0
fail=0

payload() { python3 -c 'import json,sys; print(json.dumps({"tool_name":"Bash","tool_input":{"command":sys.argv[1]}}))' "$1"; }

# expect <name> <allow|deny> <command>
expect() {
  local name="$1" want="$2" cmd="$3" out got
  out="$(payload "$cmd" | bash "$guard")"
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

# Merging is not a session's job (ADR-041): Agent PR arms auto-merge.
expect "merge by REST"                    deny  "gh api -X PUT repos/o/r/pulls/12/merge -f merge_method=squash"
expect "merge with a variable number"     deny  "gh api -X PUT repos/o/r/pulls/\$N/merge -f merge_method=squash"
expect "gh pr merge"                      deny  "gh pr merge 12 --squash"
expect "auto-merge on"                    deny  "gh api -X PUT repos/o/r/pulls/12/ccr/auto_merge -f merge_method=squash"
expect "auto-merge off"                   allow "gh api -X DELETE repos/o/r/pulls/12/ccr/auto_merge"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
