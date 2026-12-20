#!/usr/bin/env bash
# Stop hook: a session may not finish with a failing scripts/check.sh (docs/studio/OPERATING-MODEL.md).
#
# Runs only in cloud sessions (CLAUDE_CODE_REMOTE=true) or when scripts/loop.sh sets STUDIO_STOP_CHECK=1,
# so an interactive session on the owner's Mac is never held up. Skips when the branch has nothing
# beyond origin/main. Exit 2 sends the failure back to the agent to fix; after three tries in one
# session it lets the session stop and says so, so a broken check can't loop forever.
set -uo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ] && [ "${STUDIO_STOP_CHECK:-}" != "1" ]; then
  exit 0
fi

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="${CLAUDE_PROJECT_DIR:-$(cd "$here/../.." && pwd)}"
cd "$root" || exit 0
[ -f scripts/check.sh ] || exit 0

payload="$(cat 2>/dev/null || true)"
session="$(printf '%s' "$payload" | python3 -c 'import json,sys
try: print(json.load(sys.stdin).get("session_id") or "")
except Exception: print("")' 2>/dev/null || true)"
session="$(printf '%s' "${session:-default}" | tr -cd 'A-Za-z0-9_-')"
tries_file="${TMPDIR:-/tmp}/studio-check-tries-${session:-default}"

# Nothing to check: clean tree and no commits beyond main.
if [ -z "$(git status --porcelain 2>/dev/null)" ]; then
  ahead="$(git rev-list --count origin/main..HEAD 2>/dev/null || echo 1)"
  if [ "$ahead" = "0" ]; then
    echo "on-stop: nothing changed, check skipped"
    exit 0
  fi
fi

tries="$(cat "$tries_file" 2>/dev/null || echo 0)"
case "$tries" in *[!0-9]* | '') tries=0 ;; esac
tries=$((tries + 1))
echo "$tries" > "$tries_file"

if [ "$tries" -gt 3 ]; then
  rm -f "$tries_file"
  echo '{"systemMessage": "scripts/check.sh still fails after 3 tries; stopping anyway. Say so in your report and do not mark the PR ready."}'
  exit 0
fi

if bash scripts/check.sh >&2; then
  rm -f "$tries_file"
  echo "on-stop: scripts/check.sh passed"
  exit 0
fi

echo "on-stop: scripts/check.sh failed (try $tries of 3). Fix the failures above before stopping, or say why you can't." >&2
exit 2
