#!/usr/bin/env bash
# Keeps the CI/CD docs true to ADR-041: no owner click-sequences for the rules of main, and
# no references to the machinery that was removed. ADRs are history and are not checked.
set -uo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root" || exit 1
pass=0
fail=0

ok() { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

# none <name> <extended regex> <files...>: the pattern must not appear in any file
none() {
  local name="$1" re="$2" hits
  shift 2
  hits="$(grep -nE "$re" "$@" 2>/dev/null || true)"
  if [ -z "$hits" ]; then ok "$name"; else bad "$name"; printf '%s\n' "$hits" | head -5; fi
}

docs="$(git ls-files 'docs/*.md' 'docs/runbooks/*.md' '*/CONTEXT.md' 'CONTEXT.md' README.md AGENTS.md | grep -v '^docs/adr/')"
# shellcheck disable=SC2086
none "no removed machinery in the docs" 'risk-paths|risk-tier|brief-risk|approved-diff|Risk Gate|risk:(low|medium|high|above)|risk\.yml' $docs
none "no owner setup sequence for the ruleset" 'Setup \(owner|gh api -X PUT repos/[^ ]*/rulesets' docs/runbooks/change-control.md docs/runbooks/cloud-sessions.md
none "sessions are not told to merge" '^(gh pr merge|gh api -X PUT [^ ]*/merge|  -f merge_method)' docs/runbooks/cloud-sessions.md

for f in .github/workflows/*.yml; do
  none "no risk workflow wiring in $f" 'workflows: \[Risk\]|risk-tier\.sh|risk-paths' "$f"
done

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
