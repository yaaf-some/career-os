#!/usr/bin/env bash
# Points this clone at the shared hooks in .githooks/. Run once per clone.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
chmod +x "$root/.githooks/pre-commit" "$root/.claude/hooks/guard.sh" "$root/scripts/test-guard.sh"
git -C "$root" config core.hooksPath .githooks
echo "installed: core.hooksPath = .githooks (pre-commit runs on every commit)"
