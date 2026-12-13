#!/usr/bin/env bash
# Tests risk-tier.sh with made-up path lists. No network, no secrets.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tier="$here/risk-tier.sh"
pass=0
fail=0

# expect <name> <expected tier> <paths, one per line>
expect() {
  local name="$1" want="$2" paths="$3" got
  got="$(printf '%s\n' "$paths" | bash "$tier" | head -n 1)"
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1))
    echo "ok   $name"
  else
    fail=$((fail + 1))
    echo "FAIL $name (expected $want, got $got)"
  fi
}

expect "nothing changed is low"             low    ""
expect "web screen is low"                  low    "apps/web/src/app/Today.tsx"
expect "docs are low"                       low    "docs/runbooks/deploy.md"
expect "a Worker test is low"               low    "apps/worker/test/extract/run.test.ts"
expect "a Worker route is medium"           medium "apps/worker/src/routes/jobs.ts"
expect "the widget is medium"               medium "widget/today.js"
expect "an unknown folder is medium"        medium "tools/new-thing.sh"
expect "web plus a route is medium"         medium "$(printf 'apps/web/src/a.tsx\napps/worker/src/routes/x.ts')"
expect "access.ts is high"                  high   "apps/worker/src/access.ts"
expect "the CSP file is high"               high   "apps/worker/src/security.ts"
expect "CSRF is high"                       high   "apps/worker/src/csrf.ts"
expect "a migration is high"                high   "apps/worker/migrations/0017_new.sql"
expect "wrangler config is high"            high   "apps/worker/wrangler.jsonc"
expect "the posting guard is high"          high   "apps/worker/src/guard/rules.ts"
expect "STS worker is high"                 high   "apps/sts/src/index.ts"
expect "a workflow is high"                 high   ".github/workflows/ci.yml"
expect "CODEOWNERS is high"                 high   ".github/CODEOWNERS"
expect "infra is high"                      high   "infra/access.tf"
expect "agent settings are high"            high   ".claude/settings.json"
expect "an agent hook is high"              high   ".claude/hooks/guard.sh"
expect "agent factory CONTEXT is low"        low    ".agents/CONTEXT.md"
expect "AGENTS.md is high"                  high   "AGENTS.md"
expect "apps/web/CONTEXT.md is low"         low    "apps/web/CONTEXT.md"
expect "the trust doc is high"              high   "docs/trust.md"
expect "a lockfile is low"                  low    "apps/web/package-lock.json"
expect "pnpm lockfile is medium"            medium "pnpm-lock.yaml"
expect "a manifest is medium"               medium "apps/worker/package.json"
expect "one high path makes it all high"    high   "$(printf 'apps/web/src/a.tsx\ndocs/x.md\napps/worker/src/access.ts')"

# The high paths are listed after the tier.
listed="$(printf 'apps/web/a.tsx\napps/worker/src/csrf.ts\ninfra/main.tf\n' | bash "$tier" | tail -n +2 | tr '\n' ' ')"
if [ "$listed" = "apps/worker/src/csrf.ts infra/main.tf " ]; then
  pass=$((pass + 1)); echo "ok   high paths are listed"
else
  fail=$((fail + 1)); echo "FAIL high paths are listed (got: $listed)"
fi

# A missing list fails closed.
got="$(echo "apps/web/a.tsx" | RISK_PATHS_FILE=/nonexistent bash "$tier" | head -n 1)"
if [ "$got" = "high" ]; then
  pass=$((pass + 1)); echo "ok   a missing list is high"
else
  fail=$((fail + 1)); echo "FAIL a missing list is high (got $got)"
fi

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
