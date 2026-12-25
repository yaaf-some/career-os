#!/usr/bin/env bash
# Picks CI's lanes from a PR's changed paths (one per line on stdin) and prints
#   lint=… web=… worker=… e2e=… assets=…
# one per line, each true or false, ready for $GITHUB_OUTPUT. Empty input runs every lane.
# The security and rules lanes always run, so they aren't printed. Tested by ci-lanes.test.sh.
set -euo pipefail

changed="$(cat)"
lanes=(lint web worker e2e assets)

if [ -z "$changed" ]; then
  for k in "${lanes[@]}"; do echo "$k=true"; done
  exit 0
fi

# Markdown never runs a code lane: a CONTEXT.md or runbook edit inside apps/ is docs.
code="$(printf '%s\n' "$changed" | grep -Ev '\.md$' || true)"
has_match() {
  [ -n "$code" ] && printf '%s\n' "$code" | grep -Eq "$1"
}

# Changing CI itself, configs, or what every lane installs, runs everything.
shared='package\.json$|pnpm-workspace\.yaml$|pnpm-lock\.yaml$|\.npmrc$|biome\.json$|apps/web/tsconfig\.json$|apps/worker/tsconfig(\.rpc)?\.json$|scripts/check\.sh$|\.github/scripts/ci-lanes\.sh$|\.github/workflows/ci\.yml$|\.github/actions/setup-workspace/'

lint=false web=false worker=false e2e=false assets=false

# Biome reads the whole tree, so anything it lints runs the lint lane, engine experiments
# included (a Godot-only PR once skipped it and left main red).
if has_match "^(apps/|packages/|scripts/|gate/|godot/|experiments/|biome\.json$|$shared)"; then
  lint=true
fi
if has_match "^(apps/web/|apps/worker/src/csp\.ts$|packages/|$shared)"; then
  web=true
  e2e=true
fi
# The web typechecks against the Worker's route types (ADR-039), so a Worker source change runs
# the web lane too (not its browser tests).
if has_match '^apps/worker/src/'; then
  web=true
fi
if has_match "^(apps/worker/|apps/web/|packages/|$shared)"; then
  worker=true
fi
# The asset manifest checks the exports and every copy apps use (packages/assets/README.md).
if has_match "^(packages/assets/|apps/web/public/models/|pnpm-lock\.yaml$|\.npmrc$|scripts/check\.sh$|\.github/scripts/ci-lanes\.sh$|\.github/workflows/ci\.yml$|\.github/actions/setup-workspace/)"; then
  assets=true
fi

echo "lint=$lint"
echo "web=$web"
echo "worker=$worker"
echo "e2e=$e2e"
echo "assets=$assets"
