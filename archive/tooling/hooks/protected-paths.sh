#!/usr/bin/env bash
# PreToolUse guard for Edit, Write, MultiEdit and NotebookEdit (see .claude/settings.json).
# Reads .github/CODEOWNERS through .github/scripts/codeowners.sh, the single list of paths
# that need the owner review (ADR-041).
#   - the "rails" section (agent instructions, hooks, settings): asks first, because these
#     are the limits on the agent itself;
#   - any other protected path: lets the edit through with a note, because GitHub holds the
#     PR for the owner review anyway, and asking on every edit is only friction.
# Prints a decision on stdout and exits 0; silent exit 0 = allow.
set -uo pipefail

payload="$(cat)"
root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# The edited file path inside the repository, or nothing. (A function, not an inline command
# substitution: macOS bash 3.2 cannot parse a heredoc inside one.)
relpath() {
  python3 - "$1" "$2" <<'PY'
import json, os, sys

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
root = os.path.realpath(root)
full = os.path.realpath(path if os.path.isabs(path) else os.path.join(root, path))
if not (full == root or full.startswith(root + os.sep)):
    sys.exit(0)  # outside the repository: not this hook business
print(os.path.relpath(full, root).replace(os.sep, "/"))
PY
}

# decide <ask|note> <reason>
decide() {
  python3 - "$1" "$2" <<'PY'
import json, sys

kind, reason = sys.argv[1], sys.argv[2]
if kind == "ask":
    out = {"hookEventName": "PreToolUse", "permissionDecision": "ask", "permissionDecisionReason": reason}
else:
    out = {"hookEventName": "PreToolUse", "additionalContext": reason}
print(json.dumps({"hookSpecificOutput": out}))
PY
}

rel="$(relpath "$payload" "$root")"
[ -n "$rel" ] || exit 0

codeowners="$root/.github/CODEOWNERS"
matcher="$here/../../.github/scripts/codeowners.sh"

if [ ! -f "$codeowners" ] || [ ! -f "$matcher" ]; then
  decide ask "The protected-path list (.github/CODEOWNERS) is missing, so every edit asks first ($rel)."
  exit 0
fi

if [ -n "$(printf '%s\n' "$rel" | bash "$matcher" match rails "$codeowners")" ]; then
  decide ask "$rel limits what agents may do (.github/CODEOWNERS, rails). Check that this change is in the task scope before going on; its PR needs the owner review."
  exit 0
fi
if [ -n "$(printf '%s\n' "$rel" | bash "$matcher" match "" "$codeowners")" ]; then
  decide note "$rel is a protected path (.github/CODEOWNERS): its PR will wait for the owner review before it merges."
fi
exit 0
