#!/usr/bin/env bash
# Compares a PR's risk tier with the risk its agent brief expected.
#
#   brief-risk.sh expected <  issue-body        prints low, medium or high, or nothing
#   brief-risk.sh issues   <  pr-body           prints the issue numbers the PR closes or refs
#   brief-risk.sh compare  <pr-tier> <expected> prints "above" when the PR is riskier, else "ok"
#
# The issue body comes from the Agent brief form (.github/ISSUE_TEMPLATE/agent-brief.yml),
# which renders its dropdown as "### Expected risk" followed by the choice. Bodies are
# untrusted text: they are only matched, never run or printed back.
set -euo pipefail

rank() {
  case "$1" in
    low) echo 1 ;;
    medium) echo 2 ;;
    high) echo 3 ;;
    *) echo 0 ;;
  esac
}

case "${1:-}" in
  expected)
    awk '
      /^###[[:space:]]+Expected risk[[:space:]]*$/ { want = 1; next }
      want && /^###/ { exit }
      want && NF {
        v = tolower($1)
        if (v == "low" || v == "medium" || v == "high") print v
        exit
      }
    '
    ;;
  issues)
    # GitHub's closing keywords, plus "Brief:" and "Refs", each followed by #<number>.
    grep -oiE '(close[sd]?|fix(e[sd])?|resolve[sd]?|refs?|brief:?)[[:space:]]+#[0-9]+' \
      | grep -oE '[0-9]+$' | sort -un | head -n 5 || true
    ;;
  compare)
    pr="$(rank "${2:-}")"
    expected="$(rank "${3:-}")"
    if [ "$expected" -gt 0 ] && [ "$pr" -gt "$expected" ]; then echo above; else echo ok; fi
    ;;
  *)
    echo "usage: brief-risk.sh expected|issues|compare" >&2
    exit 2
    ;;
esac
