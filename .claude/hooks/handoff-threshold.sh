#!/usr/bin/env bash
# Claude Code hook wrapper for the shared ~250k-token auto-handoff evaluator.
# Fails open on any error (exit 0 with empty stdout).
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../.." && pwd)"
exec python3 "$root/.agents/hooks/handoff-threshold.py"
