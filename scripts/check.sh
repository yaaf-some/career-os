#!/usr/bin/env bash
# The one command that says a change is ready: what CI's lanes run together, and what the Stop hook
# runs before a cloud session may finish (docs/studio/OPERATING-MODEL.md).
#
#   bash scripts/check.sh          lint, types, unit tests, agent rails, roadmap, no new skipped tests
#   bash scripts/check.sh --full   also the production build and the Playwright e2e suite
#   bash scripts/check.sh --rules  only agent rails, shellcheck, studio scripts, roadmap and skips:
#                                  no install. CI's "Rules" lane runs this on every PR; its code
#                                  lanes run lint, types and tests only when that code changed.
#
# Runs every step even after a failure so one run shows everything to fix; exits 1 if any failed.
# CHECK_BASE overrides the commit the skipped-test scan compares against (CI passes the PR base).
# Owner-reviewed (CODEOWNERS) so a session can't weaken it to get a green run.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

full=0
rules=0
for arg in "$@"; do
  case "$arg" in
    --full) full=1 ;;
    --rules) rules=1 ;;
    -h | --help) sed -n '2,14p' "$0"; exit 0 ;;
    *) echo "check: unknown option $arg" >&2; exit 2 ;;
  esac
done

failed=()
summary=()

step() {
  local name="$1" start end
  shift
  echo "::group::check: $name" >&2
  start=$(date +%s)
  if "$@" >&2; then
    end=$(date +%s); summary+=("ok    $name ($((end - start))s)")
  else
    end=$(date +%s); summary+=("FAIL  $name ($((end - start))s)"); failed+=("$name")
  fi
  echo "::endgroup::" >&2
}

rails() {
  local t
  for t in .github/scripts/*.test.sh .claude/hooks/*.test.sh; do
    [ -e "$t" ] || continue
    bash "$t" > /dev/null || { echo "check: $t failed; run it for details" >&2; return 1; }
  done
}

shell_lint() {
  if ! command -v shellcheck > /dev/null; then
    echo "check: shellcheck not installed here; CI runs it" >&2
    return 0
  fi
  shellcheck .github/scripts/*.sh .claude/hooks/*.sh scripts/*.sh
}

# A change must not pass by switching tests off. Compares added lines against the branch point.
no_new_skips() {
  local base added
  base="${CHECK_BASE:-$(git merge-base HEAD origin/main 2> /dev/null || true)}"
  if [ -z "$base" ]; then
    echo "check: origin/main not fetched; skipped-test scan needs it" >&2
    return 0
  fi
  added="$(git diff "$base" -U0 -- '*.test.*' '*.spec.*' 'apps/*/e2e/**' 'apps/*/test/**' \
    | grep -E '^\+[^+]' | grep -E '\b(it|test|describe)\.(skip|only|fixme)\b|\btest\.fixme\(|\bxit\(' || true)"
  if [ -n "$added" ]; then
    echo "check: this change adds skipped or focused tests:" >&2
    echo "$added" >&2
    return 1
  fi
}

# A change must not pass by silencing lint or type errors instead of fixing them.
no_new_suppressions() {
  local base added
  base="${CHECK_BASE:-$(git merge-base HEAD origin/main 2> /dev/null || true)}"
  if [ -z "$base" ]; then
    echo "check: origin/main not fetched; suppression scan needs it" >&2
    return 0
  fi
  added="$(git diff "$base" -U0 -- '*.ts' '*.tsx' '*.js' '*.jsx' '*.mjs' '*.cjs' ':!**/test/fixtures/**' \
    | grep -E '^\+[^+]' \
    | grep -E 'biome-ignore|@ts-ignore|@ts-expect-error|eslint-disable|\bas any\b' || true)"
  if [ -n "$added" ]; then
    echo "check: this change adds lint or type suppressions (fix the root cause instead of silencing it):" >&2
    echo "$added" >&2
    return 1
  fi
}

if [ "$rules" = 1 ] && [ "$full" = 1 ]; then
  echo "check: --rules and --full don't go together" >&2
  exit 2
fi

if [ "$rules" = 0 ]; then
  if [ ! -d node_modules ]; then
    step "install (frozen lockfile)" pnpm install --frozen-lockfile
  fi
  step "lint" pnpm lint
  step "typecheck" pnpm typecheck
  step "unit tests" pnpm test
fi
step "agent rails tests" rails
step "shellcheck" shell_lint
step "studio scripts tests" node --test 'scripts/*.test.mjs'
step "roadmap" node scripts/roadmap.mjs check
step "no new suppressions" no_new_suppressions
step "no new skipped tests" no_new_skips

if [ "$full" = 1 ]; then
  step "build" pnpm build
  step "e2e" pnpm e2e
fi

echo
printf '%s\n' "${summary[@]}"
if [ "${#failed[@]}" -gt 0 ]; then
  echo "check: ${#failed[@]} step(s) failed: ${failed[*]}"
  exit 1
fi
echo "check: all passed"
