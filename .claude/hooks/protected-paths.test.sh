#!/usr/bin/env bash
# Tests protected-paths.sh with made-up hook payloads against the real .github/CODEOWNERS.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../.." && pwd)"
hook="$here/protected-paths.sh"
pass=0
fail=0

payload() { python3 -c 'import json,sys; print(json.dumps({"tool_name":sys.argv[1],"tool_input":{"file_path":sys.argv[2]}}))' "$1" "$2"; }

# expect <name> <allow|note|ask|deny> <tool> <path> [project dir]  (note = allowed with a heads-up)
expect() {
  local name="$1" want="$2" tool="$3" path="$4" dir="${5:-$root}" out got
  out="$(payload "$tool" "$path" | CLAUDE_PROJECT_DIR="$dir" bash "$hook")"
  if [[ "$out" == *'"deny"'* ]]; then got=deny; elif [[ "$out" == *'"ask"'* ]]; then got=ask; elif [[ "$out" == *additionalContext* ]]; then got=note; else got=allow; fi
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (wanted $want, got $got: $out)"
  fi
}

expect "a web screen"              allow Edit  "$root/apps/web/src/app/Today.tsx"
expect "a Worker route"            allow Write "$root/apps/worker/src/routes/jobs.ts"
expect "a runbook"                 allow Edit  "$root/docs/runbooks/deploy.md"
expect "outside the repo"          allow Write "/tmp/notes.md"
expect "relative path, low"        allow Edit  "apps/web/src/app/Today.tsx"
expect "access.ts"                 note  Edit  "$root/apps/worker/src/access.ts"
expect "relative access.ts"        note  Edit  "apps/worker/src/access.ts"
expect "a migration"               note  Write "$root/apps/worker/migrations/0099_new.sql"
expect "a workflow"                note  MultiEdit "$root/.github/workflows/ci.yml"
expect "the hook itself"           deny  Edit  "$root/.claude/hooks/guard.sh"
expect "agent settings"            deny  Edit  "$root/.claude/settings.json"
expect "shared skill (auto-merges)" allow Edit  "$root/.agents/skills/verify/SKILL.md"
expect "apps/web/CONTEXT.md (auto-merges)" allow Edit  "$root/apps/web/CONTEXT.md"
expect "AGENTS.md (rails)"         deny  Edit  "$root/AGENTS.md"
expect "biome.json (protected)"    note  Edit  "$root/biome.json"
expect "the trust doc"             note  Edit  "$root/docs/trust.md"
expect "a lockfile (auto-merges)" allow Write "$root/apps/worker/package-lock.json"
expect "dot-dot back in"           note  Edit  "$root/apps/web/../worker/src/csrf.ts"
expect "other tools pass"          allow Read  "$root/apps/worker/src/access.ts"
expect "the check script"          deny  Edit  "$root/scripts/check.sh"
expect "a stage acceptance test"   deny  Write "$root/apps/web/e2e/acceptance/stage-1.spec.ts"
expect "an ordinary e2e test"      allow Edit  "$root/apps/web/e2e/app.spec.ts"
expect "the roadmap (merges on CI)" allow Edit "$root/docs/studio/ROADMAP.md"
expect "Codex limits"              deny  Edit  "$root/.codex/config.toml"

# A missing list fails closed inside the repo.
empty="$(mktemp -d)"
trap 'rm -rf "$empty"' EXIT
mkdir -p "$empty/apps/web"
expect "missing list denies"       deny  Edit  "$empty/apps/web/a.tsx" "$empty"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
