#!/usr/bin/env bash
# Picks CI's lanes from a PR's changed paths (one per line on stdin) and prints:
#   lint=<true|false>
#   web=<true|false>
#   worker=<true|false>
#   e2e=<true|false>
#   assets=<true|false>
#   stateful=<true|false> (web or worker changes)
#   e2e_mode=<skip|smoke|full>
# ready for $GITHUB_OUTPUT. Security and rules lanes always run, so they aren't printed.
#
# Environment / flags:
#   PR_DRAFT=true (or --draft)  Run only smoke e2e on Web App PRs; CI Gate stays non-green
#                               until ready_for_review runs full 3x WebKit.
#
# Section 5 lanes (fail-closed: empty input or ANY unmatched path runs ALL lanes, e2e_mode=full).
set -euo pipefail

draft="${PR_DRAFT:-false}"
if [ "${1:-}" = "--draft" ]; then
  draft=true
fi

changed="$(cat)"
all_lanes() {
  echo "lint=true"
  echo "web=true"
  echo "worker=true"
  echo "e2e=true"
  echo "assets=true"
  echo "stateful=true"
  echo "e2e_mode=full"
}

if [ -z "$changed" ]; then
  all_lanes
  exit 0
fi

# Exact Rules / CI / Config files that always force ALL lanes (and full e2e even on draft).
rules_re='^(\.github/|\.claude/|\.agents/hooks(\.json|/)|\.codex/|AGENTS\.md$|CLAUDE\.md$|GEMINI\.md$|REVIEW\.md$|biome\.json$|tsconfig[^/]*\.json$|apps/[^/]+/tsconfig[^/]*\.json$|\.npmrc$|package\.json$|pnpm-workspace\.yaml$|pnpm-lock\.yaml$|scripts/check\.sh$|apps/web/scripts/budget\.mjs$|apps/web/e2e/acceptance/)'
# Docs lane: Markdown anywhere EXCEPT rule files above and docs/trust.md (Worker/Auth/Data).
docs_re='\.md$'
# Art / Assets lane.
assets_re='^(packages/assets/|apps/web/public/models/)'
assets_code_re='^packages/assets/.*\.(js|mjs|cjs|ts|tsx|jsx|json)$'
# Worker / Auth / Data lane.
worker_re='^(apps/worker/|apps/web/cloudflare\.config\.ts$|docs/trust\.md$)'
# Web App lane.
web_re='^(apps/web/|packages/)'

lint=false web=false worker=false e2e=false assets=false force_full=false

while IFS= read -r path; do
  [ -n "$path" ] || continue

  # Rules / CI / Config always run every lane with full e2e.
  if grep -Eq "$rules_re" <<< "$path"; then
    all_lanes
    exit 0
  fi

  matched=false

  # docs/trust.md is Worker / Auth / Data (never docs-only).
  if [ "$path" = "docs/trust.md" ]; then
    matched=true
    worker=true
    continue
  fi

  # Docs-only Markdown anywhere else (rule files already caught above).
  if grep -Eq "$docs_re" <<< "$path"; then
    matched=true
    continue
  fi

  # Worker / Auth / Data.
  if grep -Eq "$worker_re" <<< "$path"; then
    matched=true
    worker=true
    lint=true
    # Web typechecks against Worker route types (ADR-039); CSP changes also run browser checks.
    if grep -Eq '^apps/worker/src/' <<< "$path" || [ "$path" = "apps/web/cloudflare.config.ts" ]; then
      web=true
    fi
    if [ "$path" = "apps/worker/src/csp.ts" ]; then
      e2e=true
    fi
    continue
  fi

  # Art / Assets lane (binary models skip lint/web/worker/e2e; code inside packages/assets runs lint).
  if grep -Eq "$assets_re" <<< "$path"; then
    matched=true
    assets=true
    if grep -Eq "$assets_code_re" <<< "$path"; then
      lint=true
    fi
    continue
  fi

  # Web App lane.
  if grep -Eq "$web_re" <<< "$path"; then
    matched=true
    lint=true
    web=true
    e2e=true
    continue
  fi

  # Unmatched path -> fail closed and run everything.
  if [ "$matched" = false ]; then
    all_lanes
    exit 0
  fi
done <<< "$changed"

if [ "$e2e" = true ]; then
  if [ "$draft" = true ] && [ "$force_full" = false ]; then
    e2e_mode=smoke
  else
    e2e_mode=full
  fi
else
  e2e_mode=skip
fi

echo "lint=$lint"
echo "web=$web"
echo "worker=$worker"
echo "e2e=$e2e"
echo "assets=$assets"
if [ "$web" = true ] || [ "$worker" = true ]; then
  echo "stateful=true"
else
  echo "stateful=false"
fi
echo "e2e_mode=$e2e_mode"
