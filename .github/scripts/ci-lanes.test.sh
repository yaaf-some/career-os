#!/usr/bin/env bash
# Tests ci-lanes.sh: Section 5 lanes, draft smoke vs ready full e2e, and fail-closed unmatched paths.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/ci-lanes.sh"
pass=0
fail=0

# expect <name> <expected lanes + mode> <paths> [draft=true|false]
expect() {
  local name="$1" want="$2" paths="$3" draft="${4:-false}" out got mode stateful
  out="$(printf '%s' "$paths" | PR_DRAFT="$draft" bash "$script")"
  got="$(grep '=true$' <<< "$out" | cut -d= -f1 | tr '\n' ' ' | sed 's/ $//')"
  [ -n "$got" ] || got=none
  mode="$(grep '^e2e_mode=' <<< "$out" | cut -d= -f2)"
  got="$got ($mode)"
  stateful="$(grep '^stateful=' <<< "$out" | cut -d= -f2)"
  if [ "$got" = "$want" ] && { [ "$stateful" = true ] || [ "$stateful" = false ]; }; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (wanted '$want', got '$got')"
  fi
}

# 1. Docs lane: security + rules only (no lint/web/worker/e2e/assets).
expect "docs only"                    "none (skip)"                       $'docs/status.md\ndocs/studio/ROADMAP.md\ndocs/runbooks/deploy.md\nREADME.md'
expect "markdown inside apps"         "none (skip)"                       $'apps/web/CONTEXT.md\napps/worker/CONTEXT.md'

# 2. Art / Assets lane.
expect "3D binary model only"         "assets (skip)"                     'apps/web/public/models/trawler.glb'
expect "assets package script"        "lint assets (skip)"                'packages/assets/scripts/assets.mjs'

# 3. Web App lane (draft -> smoke; ready -> full).
expect "web app (draft)"              "lint web e2e stateful (smoke)"              'apps/web/src/app/world/Stage.tsx' true
expect "web app (ready)"              "lint web e2e stateful (full)"               'apps/web/src/app/world/Stage.tsx' false
expect "web + model (draft)"          "lint web e2e assets stateful (smoke)"       $'apps/web/src/app/world/Stage.tsx\napps/web/public/models/trawler.glb' true

# 4. Worker / Auth / Data lane.
expect "worker source route"          "lint web worker stateful (skip)"            'apps/worker/src/routes/jobs.ts'
expect "worker test only"             "lint worker stateful (skip)"                'apps/worker/test/canonical.test.ts'
expect "real D1 acceptance test"      "lint worker stateful (skip)"          'apps/worker/test/grounded-miniflare.ts'
expect "stateful fishing test"        "lint web e2e stateful (full)"          'apps/web/e2e-catch/haul.spec.ts'
expect "stateful fishing config"      "lint web e2e stateful (full)"          'apps/web/playwright.catch.config.ts'
expect "stateful worker fixture"      "lint worker stateful (skip)"          'apps/worker/test/grounded-fixture.ts'
expect "worker csp (draft)"           "lint web worker e2e stateful (smoke)"       'apps/worker/src/csp.ts' true
expect "worker csp (ready)"           "lint web worker e2e stateful (full)"        'apps/worker/src/csp.ts' false
expect "cloudflare.config.ts"         "lint web worker stateful (skip)"            'apps/web/cloudflare.config.ts'
expect "docs/trust.md"                "worker stateful (skip)"                     'docs/trust.md'

# 5. Rules / CI / Config lane (ALWAYS full, even on draft).
expect "AGENTS.md (draft)"            "lint web worker e2e assets stateful (full)" 'AGENTS.md' true
expect "CLAUDE.md"                    "lint web worker e2e assets stateful (full)" 'CLAUDE.md'
expect "GEMINI.md"                    "lint web worker e2e assets stateful (full)" 'GEMINI.md'
expect "REVIEW.md"                    "lint web worker e2e assets stateful (full)" 'REVIEW.md'
expect ".claude/settings.json"        "lint web worker e2e assets stateful (full)" '.claude/settings.json'
expect ".agents/hooks.json"           "lint web worker e2e assets stateful (full)" '.agents/hooks.json'
expect ".codex/rules"                 "lint web worker e2e assets stateful (full)" '.codex/rules/waterline.rules'
expect "CI workflow"                  "lint web worker e2e assets stateful (full)" '.github/workflows/ci.yml'
expect "other workflow"               "lint web worker e2e assets stateful (full)" '.github/workflows/studio-status.yml'
expect "CODEOWNERS"                   "lint web worker e2e assets stateful (full)" '.github/CODEOWNERS'
expect "ci-lanes.sh"                  "lint web worker e2e assets stateful (full)" '.github/scripts/ci-lanes.sh'
expect "biome.json"                   "lint web worker e2e assets stateful (full)" 'biome.json'
expect "web tsconfig"                 "lint web worker e2e assets stateful (full)" 'apps/web/tsconfig.json'
expect "worker tsconfig"              "lint web worker e2e assets stateful (full)" 'apps/worker/tsconfig.json'
expect ".npmrc"                       "lint web worker e2e assets stateful (full)" '.npmrc'
expect "package.json"                 "lint web worker e2e assets stateful (full)" 'package.json'
expect "pnpm-workspace.yaml"          "lint web worker e2e assets stateful (full)" 'pnpm-workspace.yaml'
expect "pnpm-lock.yaml"               "lint web worker e2e assets stateful (full)" 'pnpm-lock.yaml'
expect "scripts/check.sh"             "lint web worker e2e assets stateful (full)" 'scripts/check.sh'
expect "budget.mjs"                   "lint web worker e2e assets stateful (full)" 'apps/web/scripts/budget.mjs'
expect "acceptance test (draft)"      "lint web worker e2e assets stateful (full)" 'apps/web/e2e/acceptance/stage-1.spec.ts' true

# 6. Mixed lanes (Web + Worker).
expect "web + worker (ready)"         "lint web worker e2e stateful (full)"        $'apps/web/src/main.tsx\napps/worker/src/routes/jobs.ts' false

# 7. Unmatched / empty paths fail closed -> ALL lanes, full e2e even on draft.
expect "unmatched top-level file"     "lint web worker e2e assets stateful (full)" 'unknown-tool.xyz' true
expect "unmatched folder"             "lint web worker e2e assets stateful (full)" 'scripts/roadmap.mjs' false
expect "web + unmatched (draft)"      "lint web worker e2e assets stateful (full)" $'apps/web/src/main.tsx\nnew-dir/foo.txt' true
expect "empty paths"                  "lint web worker e2e assets stateful (full)" '' true

echo "ci-lanes: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
