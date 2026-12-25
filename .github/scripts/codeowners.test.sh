#!/usr/bin/env bash
# Tests codeowners.sh against the real .github/CODEOWNERS and a made-up one.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/codeowners.sh"
real="$here/../CODEOWNERS"
pass=0
fail=0

# expect <name> <expected output> <path> [section] [file]
expect() {
  local name="$1" want="$2" path="$3" section="${4-}" file="${5:-$real}" got
  got="$(printf '%s\n' "$path" | bash "$script" match "$section" "$file")"
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (wanted '$want', got '$got')"
  fi
}

expect "workflow is protected"        ".github/workflows/ci.yml"        ".github/workflows/ci.yml"
expect "access.ts is protected"       "apps/worker/src/access.ts"       "apps/worker/src/access.ts"
expect "a migration is protected"     "apps/worker/migrations/0001.sql" "apps/worker/migrations/0001.sql"
expect "trust doc is protected"       "docs/trust.md"                   "docs/trust.md"
expect "agent hook is protected"      ".claude/hooks/guard.sh"          ".claude/hooks/guard.sh"
for doc in docs/studio/ROADMAP.md docs/studio/OPERATING-MODEL.md; do
  expect "$doc merges on CI"           ""                                "$doc"
done
for rail in AGENTS.md CLAUDE.md GEMINI.md REVIEW.md .agents/hooks.json .agents/hooks/handoff-threshold.py; do
  expect "rails: $rail"                "$rail"                           "$rail" rails
done
for cfg in pnpm-workspace.yaml .npmrc biome.json apps/web/tsconfig.json apps/worker/tsconfig.json apps/worker/tsconfig.rpc.json apps/web/scripts/budget.mjs; do
  expect "config: $cfg is protected"   "$cfg"                            "$cfg"
done
expect "the change gate is protected"  "gate/worker.js"                  "gate/worker.js"
expect "and its tests"                 "scripts/gate.test.mjs"           "scripts/gate.test.mjs"
expect "web is not"                   ""                                "apps/web/src/main.tsx"
expect "a route is not"               ""                                "apps/worker/src/routes/jobs.ts"
expect "docs are not"                 ""                                "docs/status.md"
expect "a CONTEXT.md is not"          ""                                "apps/web/CONTEXT.md"
expect "a skill is not"               ""                                ".claude/skills/github-rest/SKILL.md"
expect "a lockfile is not"            ""                                "pnpm-lock.yaml"
expect "nested AGENTS.md is not"      ""                                "apps/web/AGENTS.md"
expect "rails: a hook"                ".claude/hooks/guard.sh"          ".claude/hooks/guard.sh" rails
expect "rails: settings"              ".claude/settings.json"           ".claude/settings.json" rails
expect "rails: not a workflow"        ""                                ".github/workflows/ci.yml" rails
expect "other studio docs are not"    ""                                "docs/studio/mac-work.md"
expect "root package.json"            "package.json"                    "package.json"
expect "app package.json is not"      ""                                "apps/web/package.json"
expect "rails: check script"          "scripts/check.sh"                "scripts/check.sh" rails
expect "rails: roadmap script is not" ""                                "scripts/roadmap.mjs" rails
expect "rails: acceptance test"       "apps/web/e2e/acceptance/stage-1.spec.ts" "apps/web/e2e/acceptance/stage-1.spec.ts" rails
expect "other e2e tests are not"      ""                                "apps/web/e2e/app.spec.ts"
expect "rails: Codex rules"           ".codex/rules/waterline.rules"    ".codex/rules/waterline.rules" rails

tmp="$(mktemp)"
printf '# c\n/a/ @o\n*.sql @o\n#! rails\n/b.md @o\n' > "$tmp"
expect "glob crosses /"               "x/y/z.sql"                       "x/y/z.sql" "" "$tmp"
expect "directory prefix"             "a/deep/f"                        "a/deep/f" "" "$tmp"
expect "no partial directory match"   ""                                "ab/f" "" "$tmp"
expect "section only"                 ""                                "a/f" rails "$tmp"
expect "section hit"                  "b.md"                            "b.md" rails "$tmp"
rm -f "$tmp"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
