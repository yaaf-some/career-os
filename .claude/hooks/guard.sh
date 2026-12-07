#!/usr/bin/env bash
# PreToolUse guard for Bash (see .claude/settings.json). Reads the hook JSON on stdin.
# Blocks by printing a deny decision on stdout and exiting 0; silent exit 0 = allow.
# Needs only python3 (no jq). Keep the rules few and obvious.
set -uo pipefail

payload="$(cat)"

python3 - "$payload" <<'PY'
import json, re, sys

raw = sys.argv[1]
try:
    data = json.loads(raw)
except Exception:
    sys.exit(0)  # not a payload we understand: do not guess, do not block

if data.get("tool_name") != "Bash":
    sys.exit(0)
cmd = (data.get("tool_input") or {}).get("command", "") or ""

rules = [
    (r"\bgit\s+push\b[^\n;&|]*\b(main|master)\b",
     "Pushing to main is not allowed. Open a branch and a PR."),
    (r"\bgit\s+push\b[^\n;&|]*(--force|\s-f\b)",
     "Force-pushing is not allowed."),
    (r"(^|[\s;&|])(bash\s+)?(\./)?scripts/deploy\.sh\b",
     "scripts/deploy.sh is owner-only. Ask the owner."),
    (r"\bdocker(-compose|\s+compose)\b[^\n;&|]*\bdown\b[^\n;&|]*(-v\b|--volumes)",
     "docker compose down with volumes would delete data. Ask the owner."),
    (r"\brm\s+-[a-zA-Z]*[rR][a-zA-Z]*f?[a-zA-Z]*\s+(/|~|\$HOME|\.git\b)(\s|$|/)",
     "Recursive delete of a home, root or .git path is blocked."),
    # Reading .env* via a shell command. .env.example is allowed on purpose.
    (r"\b(cat|less|more|head|tail|grep|sed|awk|bat|source|xxd|strings)\b[^\n;&|]*"
     r"(^|[\s/'\"=])\.env(?!\.example)(\.[A-Za-z0-9_-]+)?(?![A-Za-z0-9_-])",
     "Reading .env (secrets) through the shell is blocked. Use .env.example for the shape."),
]

for pattern, reason in rules:
    if re.search(pattern, cmd):
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": reason,
        }}))
        sys.exit(0)

sys.exit(0)
PY
exit 0
