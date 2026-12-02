#!/usr/bin/env bash
# Runs the local CI gate for open PRs that need one, and squash-merges green
# owner PRs carrying the `automerge` label through scripts/merge-pr.sh --automerge
# (EVO-30). Meant for launchd (every couple of minutes); safe to run by hand.
# At most one PR gated or merged per run.
#
# Only PRs from the owner's own branches in this repository are run or merged
# automatically. A fork, or another author such as Dependabot, never runs here
# on its own, because a gate builds and tests the PR's code on this machine.
# Run those by hand after reading the diff: scripts/ci-local.sh --pr N
set -uo pipefail

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
STATUS_CONTEXT="${CI_STATUS_CONTEXT:-local-ci/gate}"
export PATH="$PATH:/opt/homebrew/bin"

# Prints "yes" when the head commit still needs a gate run.
# $1 = gate state on the head ("" none, pending, success, failure, error),
# $2 = 1 when a gate is running right now.
needs_run() {
  case "$1" in
    success | failure | error) echo no ;;
    pending) [ "${2:-0}" = 1 ] && echo no || echo yes ;; # a dead run left it pending
    *) echo yes ;;
  esac
}

gate_running() { [ -f "${CAREER_OS_CI_LOCK:-$HOME/.career-os-ci/lock}/pid" ] && kill -0 "$(cat "${CAREER_OS_CI_LOCK:-$HOME/.career-os-ci/lock}/pid" 2>/dev/null)" 2>/dev/null && echo 1 || echo 0; }

main() {
  local repo owner prs
  # launchd starts in `/`; `gh` needs to be inside the repository.
  cd "$SELF_DIR/.." || exit 1
  repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)" || exit 1
  owner="${repo%%/*}"
  [ "$(gate_running)" = 1 ] && exit 0

  prs="$(gh pr list --state open --base main --json number,headRefOid,author,isCrossRepository,isDraft,labels \
    --jq '.[] | [.number, .headRefOid, (.isCrossRepository|tostring), (.isDraft|tostring), ([.labels[]?.name == "automerge"] | any | tostring), (.author.login // "")] | @tsv')" || exit 1

  local number sha fork draft automerge author state
  while IFS=$'\t' read -r number sha fork draft automerge author; do
    [ -n "$number" ] || continue
    [ -n "$owner" ] && [ "$author" = "$owner" ] || continue
    [ "$fork" = "false" ] || continue
    [ "$draft" = "false" ] || continue
    state="$(gh api "repos/$repo/commits/$sha/status" --jq "[.statuses[] | select(.context == \"$STATUS_CONTEXT\")] | first | .state // \"\"" 2>/dev/null)" || continue
    if [ "$state" = "success" ] && [ "$automerge" = "true" ]; then
      echo "automerge for PR $number ($sha)"
      if "$SELF_DIR/merge-pr.sh" --automerge "$number"; then
        exit 0
      fi
      echo "automerge skipped for PR $number ($sha); continuing" >&2
      continue
    fi
    if [ "$(needs_run "$state" "$(gate_running)")" = yes ]; then
      echo "gate for PR $number ($sha)"
      if "$SELF_DIR/ci-local.sh" --pr "$number"; then
        if [ "$automerge" = "true" ]; then
          echo "automerge for PR $number ($sha)"
          "$SELF_DIR/merge-pr.sh" --automerge "$number" || echo "automerge skipped for PR $number ($sha)" >&2
        fi
      fi
      exit 0
    fi
  done <<<"$prs"
}

if [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then
  main "$@"
fi
