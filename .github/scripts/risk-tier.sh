#!/usr/bin/env bash
# Sorts a change into a risk tier from the paths it touches (docs/runbooks/change-control.md).
# Reads one path per line on stdin and prints the tier (low, medium or high) on the first
# line, then one line per path that made it high. Exit 0 always; the caller decides.
#
#   high:   who gets in, what the browser is allowed to do, what the database looks like,
#           how code reaches production, what agents are allowed to do, and dependencies.
#   medium: the rest of the Worker and the widget (API behaviour, no trust boundary).
#   low:    the web app, docs and tests.
# A path that matches nothing is medium, so a new top-level folder is never silently low.
#
# Keep the high list in step with .github/CODEOWNERS and the Edit/Write guard in
# .claude/hooks/protected-paths.sh, which read the same list from .github/risk-paths.
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
list="${RISK_PATHS_FILE:-$here/../risk-paths}"

if [ ! -r "$list" ]; then
  echo "high"
  echo "(risk path list $list is missing)"
  exit 0
fi

# Patterns are shell globs where * also crosses '/'. Blank lines and # comments are skipped.
high_patterns=()
while IFS= read -r pattern || [ -n "$pattern" ]; do
  high_patterns+=("$pattern")
done < <(grep -v -e '^[[:space:]]*#' -e '^[[:space:]]*$' "$list" || true)

tier_of() {
  local path="$1" pattern
  for pattern in ${high_patterns[@]+"${high_patterns[@]}"}; do
    # shellcheck disable=SC2053  # the pattern is meant to glob
    if [[ "$path" == $pattern ]]; then
      echo high
      return
    fi
  done
  case "$path" in
    apps/web/*|docs/*|apps/worker/test/*|*.md) echo low ;;
    apps/worker/*|packages/*|widget/*) echo medium ;;
    *) echo medium ;;
  esac
}

tier=low
high_paths=()
while IFS= read -r path || [ -n "$path" ]; do
  [ -z "$path" ] && continue
  t="$(tier_of "$path")"
  case "$t" in
    high)
      tier=high
      high_paths+=("$path")
      ;;
    medium)
      [ "$tier" = low ] && tier=medium
      ;;
  esac
done

echo "$tier"
for p in ${high_paths[@]+"${high_paths[@]}"}; do
  echo "$p"
done
