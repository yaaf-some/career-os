#!/usr/bin/env bash
# PreToolUse guard for Edit, Write, MultiEdit and NotebookEdit (see .claude/settings.json).
# Asks the user first when an agent is about to change a high-risk path from
# .github/risk-paths (the same list the Risk Gate uses, docs/runbooks/change-control.md).
# Prints an "ask" decision on stdout and exits 0; silent exit 0 = allow.
#
# The Bash guard (guard.sh) only sees shell commands, so without this hook an edit to
# worker/src/access.ts or a workflow through the editor tools would pass unnoticed.
set -uo pipefail

payload="$(cat)"
root="${CLAUDE_PROJECT_DIR:-$(pwd)}"

python3 - "$payload" "$root" <<'PY'
import fnmatch, json, os, sys

raw, root = sys.argv[1], sys.argv[2]
try:
    data = json.loads(raw)
except Exception:
    sys.exit(0)

if data.get("tool_name") not in ("Edit", "Write", "MultiEdit", "NotebookEdit"):
    sys.exit(0)
tool_input = data.get("tool_input") or {}
path = tool_input.get("file_path") or tool_input.get("notebook_path") or ""
if not path:
    sys.exit(0)


def ask(reason):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "ask",
        "permissionDecisionReason": reason,
    }}))
    sys.exit(0)


root = os.path.realpath(root)
full = os.path.realpath(path if os.path.isabs(path) else os.path.join(root, path))
if not (full == root or full.startswith(root + os.sep)):
    sys.exit(0)  # outside the repository: not this hook's business
rel = os.path.relpath(full, root).replace(os.sep, "/")

list_path = os.path.join(root, ".github", "risk-paths")
try:
    with open(list_path, encoding="utf-8") as f:
        patterns = [line.strip() for line in f
                    if line.strip() and not line.lstrip().startswith("#")]
except OSError:
    ask(f"The high-risk path list is missing, so every edit asks first ({rel}).")

# fnmatch's * crosses '/', the same as the Risk Gate's bash globs.
for pattern in patterns:
    if fnmatch.fnmatchcase(rel, pattern):
        ask(f"{rel} is high risk (.github/risk-paths): its PR will need the owner's review. "
            "Check that this change is in the task's scope before going on.")
sys.exit(0)
PY
exit 0
