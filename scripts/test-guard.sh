#!/usr/bin/env bash
# Checks .claude/hooks/guard.sh against known payloads: risky commands must be denied,
# ordinary ones (and reading .env.example) must pass. Exit 1 on any mismatch.
set -uo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
guard="$root/.claude/hooks/guard.sh"
fail=0

check() {  # check <expect: deny|allow> <command>
  local want="$1" cmd="$2" out got
  out="$(python3 -c 'import json,sys; print(json.dumps({"tool_name":"Bash","tool_input":{"command":sys.argv[1]}}))' "$cmd" | "$guard")"
  if [[ "$out" == *'"permissionDecision": "deny"'* || "$out" == *'"permissionDecision":"deny"'* ]]; then got=deny; else got=allow; fi
  if [[ "$got" == "$want" ]]; then
    printf 'ok    %-5s %s\n' "$want" "$cmd"
  else
    printf 'FAIL  want=%s got=%s : %s\n' "$want" "$got" "$cmd"; fail=1
  fi
}

# must be denied
check deny  "git push origin main"
check deny  "git push origin HEAD:main"
check deny  "git push --force origin feature"
check deny  "git push -f origin feature"
check deny  "scripts/deploy.sh --slug x"
check deny  "bash scripts/deploy.sh"
check deny  "docker compose down -v"
check deny  "rm -rf ~"
check deny  "rm -rf /"
check deny  "rm -rf .git"
check deny  "cat .env"
check deny  "cat ./.env.local"
check deny  "grep SECRET .env"
check deny  "head -n 5 .env.production"

# must be allowed
check allow "git push -u origin chore/agent-guardrails"
check allow "git status -sb"
check allow "cat .env.example"
check allow "grep -n KEY .env.example"
check allow "cargo test --locked"
check allow "rm -rf target/debug/tmp"
check allow "scripts/queue.sh cargo test"
check allow "echo 'main branch notes'"
check allow "ls -la .claude"

# non-Bash payloads and garbage must never block
out="$(echo '{"tool_name":"Read","tool_input":{"file_path":"x"}}' | "$guard")"
if [[ -z "$out" ]]; then echo "ok    allow non-Bash tool"; else echo "FAIL  non-Bash blocked"; fail=1; fi
out="$(echo 'not json' | "$guard")"
if [[ -z "$out" ]]; then echo "ok    allow unparsable input"; else echo "FAIL  garbage blocked"; fail=1; fi

exit $fail
