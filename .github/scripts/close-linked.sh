#!/usr/bin/env bash
# Lists the issues a merged pull request says it closes (close-linked.yml).
#
# GitHub's own closing keywords leave the issue open when the agent App's auto-merge
# merges the PR (seen on every agent PR, 2026-12-15), so the workflow closes them itself.
#
# Usage: close-linked.sh numbers   < PR body
# Prints one issue number per line, sorted and unique: each "close", "closes", "closed",
# "fix", "fixes", "fixed", "resolve", "resolves" or "resolved" (any case, an optional
# colon) followed by "#<n>" in this repository. A reference to another repository
# (owner/repo#n) or a bare "#n" without a keyword is left out.
set -euo pipefail

case "${1-}" in
  numbers)
    grep -oiE '(^|[^[:alnum:]_/.-])(close[sd]?|fix(e[sd])?|resolve[sd]?):?[[:space:]]+#[0-9]+' \
      | grep -oE '#[0-9]+$' | tr -d '#' | sort -un || true
    ;;
  *)
    echo "usage: close-linked.sh numbers < body" >&2
    exit 2
    ;;
esac
