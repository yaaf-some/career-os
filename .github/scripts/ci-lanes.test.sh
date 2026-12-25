#!/usr/bin/env bash
# Tests ci-lanes.sh: which CI lanes a PR's changed paths start.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/ci-lanes.sh"
pass=0
fail=0

# expect <name> <expected lanes that run, space separated, or "none"> <paths, one per line>
expect() {
  local name="$1" want="$2" paths="$3" got
  got="$(printf '%s' "$paths" | bash "$script" | grep '=true$' | cut -d= -f1 | tr '\n' ' ' | sed 's/ $//')"
  [ -n "$got" ] || got=none
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (wanted '$want', got '$got')"
  fi
}

# Rules and docs only: no install, no game, no WebKit.
expect "agent rules only"         none  $'AGENTS.md\nCLAUDE.md\nREVIEW.md\n.claude/settings.json\n.claude/hooks/on-stop.sh\n.codex/rules/waterline.rules\n.agents/skills/verify/SKILL.md'
expect "studio docs and roadmap"  none  $'docs/studio/ROADMAP.md\ndocs/runbooks/deploy.md\nREADME.md'
expect "Markdown inside apps"     none  $'apps/web/CONTEXT.md\napps/worker/CONTEXT.md'
expect "other workflows"          none  $'.github/workflows/studio-status.yml\n.github/CODEOWNERS\n.github/scripts/ruleset.sh'

# Code lanes, each only for its own code.
expect "studio scripts lint"      lint  $'scripts/roadmap.mjs'
expect "engine experiments lint"  lint  $'godot/waterline-test/tools/shoot.mjs\nexperiments/native-engines/godot/icon.svg'
expect "wheelhouse lint"          lint  'apps/wheelhouse/app.js'
expect "game code"                "lint web worker e2e" 'apps/web/src/app/world/Stage.tsx'
expect "acceptance tests"         "lint web worker e2e" 'apps/web/e2e/acceptance/stage-1.spec.ts'
expect "worker code"              "lint web worker" 'apps/worker/src/routes/jobs.ts'
expect "worker tests"             "lint worker" 'apps/worker/test/canonical.test.ts'
expect "3D assets"                "lint web worker e2e assets" 'apps/web/public/models/trawler.glb'
expect "asset package"            "lint web worker e2e assets" 'packages/assets/scripts/assets.mjs'

# Shared inputs run everything.
expect "CI itself"                "lint web worker e2e assets" '.github/workflows/ci.yml'
expect "ci-lanes itself"          "lint web worker e2e assets" '.github/scripts/ci-lanes.sh'
expect "check.sh"                 "lint web worker e2e assets" 'scripts/check.sh'
expect "biome.json"               "lint web worker e2e" 'biome.json'
expect ".npmrc"                   "lint web worker e2e assets" '.npmrc'
expect "web tsconfig"             "lint web worker e2e" 'apps/web/tsconfig.json'
expect "the lockfile"             "lint web worker e2e assets" 'pnpm-lock.yaml'
expect "root package.json"        "lint web worker e2e" 'package.json'
expect "no paths at all"          "lint web worker e2e assets" ''

echo "ci-lanes: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
