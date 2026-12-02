#!/usr/bin/env bash
# Squash-merges a PR only if the local gate passed for its current head (EVO-30).
#
#   scripts/merge-pr.sh 123
#
# The merge is pinned to the commit the gate checked (`--match-head-commit`), so
# a push after the gate cannot slip through. Never skips the gate; to merge
# without one, there is no supported way (fix the check, then re-run it).
set -uo pipefail

STATUS_CONTEXT="${CI_STATUS_CONTEXT:-local-ci/gate}"
export PATH="$PATH:/opt/homebrew/bin"

# $1 = gate state on the head commit. Prints nothing when fine; a reason when not.
gate_problem() {
  case "$1" in
    success) ;;
    "") echo "the local gate has not run for this commit (scripts/ci-local.sh --pr N)" ;;
    pending) echo "the local gate is still running" ;;
    *) echo "the local gate is $1 for this commit" ;;
  esac
}

main() {
  local pr="${1:?usage: scripts/merge-pr.sh PR_NUMBER}"
  local repo sha state problem
  repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)" || exit 2
  local info
  info="$(gh pr view "$pr" --json state,headRefOid,isDraft --jq '[.state, .headRefOid, (.isDraft|tostring)] | @tsv')" || exit 2
  IFS=$'\t' read -r pstate sha draft <<<"$info"
  [ "$pstate" = OPEN ] || { echo "PR $pr is $pstate" >&2; exit 1; }
  [ "$draft" = false ] || { echo "PR $pr is a draft" >&2; exit 1; }
  state="$(gh api "repos/$repo/commits/$sha/status" --jq "[.statuses[] | select(.context == \"$STATUS_CONTEXT\")] | first | .state // \"\"")"
  problem="$(gate_problem "$state")"
  if [ -n "$problem" ]; then
    echo "not merging PR $pr: $problem" >&2
    exit 1
  fi
  gh pr merge "$pr" --squash --match-head-commit "$sha"
}

if [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then
  main "$@"
fi
