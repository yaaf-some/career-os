#!/usr/bin/env bash
# Tests secret-envs.py with made-up workflows and environments. No network, no secrets.
# shellcheck disable=SC2016  # the ${{ }} texts are GitHub expressions for the made-up workflows, not shell
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/secret-envs.py"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
pass=0
fail=0

ok() { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

# expect_check <name> <0|1> <yaml text>: writes a made-up workflow and checks it
expect_check() {
  local name="$1" want="$2" text="$3" file rc
  file="$tmp/wf-$pass-$fail.yml"
  printf '%s\n' "$text" > "$file"
  python3 "$script" check "$file" > /dev/null 2>&1
  rc=$?
  if [ "$rc" -eq "$want" ]; then ok "$name"; else bad "$name (wanted exit $want, got $rc)"; fi
}

# expect_env <name> <0|1> <input json>
expect_env() {
  local name="$1" want="$2" json="$3" rc
  printf '%s' "$json" | python3 "$script" main-only some-env > /dev/null 2>&1
  rc=$?
  if [ "$rc" -eq "$want" ]; then ok "$name"; else bad "$name (wanted exit $want, got $rc)"; fi
}

job() { printf 'on: push\njobs:\n  j:\n    runs-on: ubuntu-latest\n%s    steps:\n      - run: echo "$X"\n        env:\n          X: %s\n' "$1" "$2"; }

expect_check "no secret, no environment"                0 "$(job '' 'plain')"
expect_check "GITHUB_TOKEN needs no environment"        0 "$(job '' '${{ secrets.GITHUB_TOKEN }}')"
expect_check "a secret with no environment fails"       1 "$(job '' '${{ secrets.CLOUDFLARE_API_TOKEN }}')"
expect_check "a secret in production passes"            0 "$(job '    environment: production
' '${{ secrets.CLOUDFLARE_API_TOKEN }}')"
expect_check "a secret in agent-pr passes"              0 "$(job '    environment: agent-pr
' '${{ secrets.AGENT_APP_PR_KEY }}')"
expect_check "environment as a map passes for agent-pr" 0 "$(job '    environment:
      name: agent-pr
' '${{ secrets.AGENT_APP_PR_KEY }}')"
expect_check "a secret in an unknown environment fails" 1 "$(job '    environment: staging
' '${{ secrets.ALLOWED_EMAIL }}')"
expect_check "production-approval holds no secrets"     1 "$(job '    environment: production-approval
' '${{ secrets.ALLOWED_EMAIL }}')"
expect_check "an environment from an expression fails"  1 "$(job '    environment: ${{ inputs.env }}
' '${{ secrets.ALLOWED_EMAIL }}')"
expect_check "bracket form is caught"                   1 "$(job '' "\${{ secrets['CF_ACCOUNT_ID'] }}")"
expect_check "a secret inside a condition is caught"    1 "$(job "    if: \${{ secrets.AGENT_APP_PR_KEY != '' }}
" 'plain')"
expect_check "workflow-level env with a secret fails"   1 "on: push
env:
  K: \${{ secrets.CF_ACCOUNT_ID }}
jobs:
  j:
    runs-on: ubuntu-latest
    environment: agent-pr
    steps:
      - run: true"
expect_check "secrets: inherit to a called workflow"    0 "on: push
jobs:
  call:
    uses: ./.github/workflows/deploy.yml
    secrets: inherit"
expect_check "passing a secret by name to a call fails" 1 "on: push
jobs:
  call:
    uses: ./.github/workflows/deploy.yml
    secrets:
      CF_ACCOUNT_ID: \${{ secrets.CF_ACCOUNT_ID }}"

mainonly='{"environment":{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}},"branch_policies":{"branch_policies":[{"name":"main","type":"branch"}]}}'
expect_env "main only passes"                           0 "$mainonly"
expect_env "no policy admits every branch"              1 '{"environment":{"deployment_branch_policy":null},"branch_policies":null}'
expect_env "protected branches are not main only"       1 '{"environment":{"deployment_branch_policy":{"protected_branches":true,"custom_branch_policies":false}},"branch_policies":null}'
expect_env "main and another branch fails"              1 '{"environment":{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}},"branch_policies":{"branch_policies":[{"name":"main","type":"branch"},{"name":"claude/*","type":"branch"}]}}'
expect_env "a tag policy fails"                         1 '{"environment":{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}},"branch_policies":{"branch_policies":[{"name":"main","type":"branch"},{"name":"v*","type":"tag"}]}}'
expect_env "an empty list fails"                        1 '{"environment":{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}},"branch_policies":{"branch_policies":[]}}'

lists_expected_environments() {
  local environments
  environments="$("$@")" &&
    grep -qx production <<< "$environments" &&
    grep -qx agent-pr <<< "$environments"
}

if lists_expected_environments python3 "$script" list; then
  ok "list names all main-only environments"
else
  bad "list names all main-only environments"
fi

# Exercise the same predicate: an unsuccessful producer must never pass, even
# if it printed both names; prefixes and incomplete output must fail too.
if lists_expected_environments printf '%s\n' production agent-pr; then
  ok "complete list passes"
else
  bad "complete list passes"
fi
if lists_expected_environments printf '%s\n' production-approval agent-pr ||
   lists_expected_environments printf '%s\n' production ||
   lists_expected_environments bash -c 'printf "%s\n" production agent-pr; exit 1'; then
  bad "incomplete, prefix or unsuccessful list fails"
else
  ok "incomplete, prefix or unsuccessful list fails"
fi

if (cd "$here/../.." && python3 "$script" check > /dev/null); then
  ok "the real workflows pass"
else
  bad "the real workflows pass (run: python3 .github/scripts/secret-envs.py check)"
fi

# Deploy's API token is step-scoped: set at job level it would reach install, test and build,
# which run dependencies' code.
if awk '/^      - /{step=$0} /secrets\.CLOUDFLARE_API_TOKEN/{n++; if ($0 !~ /^          / || step ~ /setup-workspace|actions\/checkout|Test before|Build the|Check the new|Smoke test/) bad=1} END{exit !(n && !bad)}' \
  "$here/../workflows/deploy.yml"; then
  ok "the deploy token stays off install, test and build"
else
  bad "the deploy token stays off install, test and build (set it on the Cloudflare steps only)"
fi

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
