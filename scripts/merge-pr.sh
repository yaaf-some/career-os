#!/usr/bin/env bash
# Squash-merges a PR only if the local gate passed for its current head (EVO-30).
#
#   scripts/merge-pr.sh 123
#   scripts/merge-pr.sh --automerge 123
#
# The merge is pinned to the commit the gate checked (`--match-head-commit`), so
# a push after the gate cannot slip through. Never skips the gate; to merge
# without one, there is no supported way (fix the check, then re-run it).
# With --automerge, also refuses unless the PR is non-fork, authored by the
# repository owner, and carries the `automerge` label.
set -uo pipefail

STATUS_CONTEXT="${CI_STATUS_CONTEXT:-local-ci/gate}"
export PATH="$PATH:/opt/homebrew/bin"

usage() {
  echo "usage: scripts/merge-pr.sh [--automerge] PR_NUMBER"
}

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
  local automerge=0 pr=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --automerge) automerge=1 ;;
      -h | --help) usage; exit 0 ;;
      -*) echo "unknown argument: $1" >&2; usage >&2; exit 2 ;;
      *)
        if [ -n "$pr" ]; then
          echo "unexpected argument: $1" >&2; usage >&2; exit 2
        fi
        pr="$1"
        ;;
    esac
    shift
  done
  [ -n "$pr" ] || { usage >&2; exit 2; }

  local repo owner sha state problem
  repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)" || exit 2
  owner="${repo%%/*}"

  local info pstate draft fork has_automerge author
  if [ "$automerge" = 1 ]; then
    info="$(gh pr view "$pr" --json state,headRefOid,isDraft,isCrossRepository,author,labels \
      --jq '[.state, .headRefOid, (.isDraft|tostring), (.isCrossRepository|tostring), ([.labels[]?.name == "automerge"] | any | tostring), (.author.login // "")] | @tsv')" || exit 2
    IFS=$'\t' read -r pstate sha draft fork has_automerge author <<<"$info"
  else
    info="$(gh pr view "$pr" --json state,headRefOid,isDraft \
      --jq '[.state, .headRefOid, (.isDraft|tostring)] | @tsv')" || exit 2
    IFS=$'\t' read -r pstate sha draft <<<"$info"
  fi

  [ "$pstate" = OPEN ] || { echo "PR $pr is $pstate" >&2; exit 1; }
  [ "$draft" = false ] || { echo "PR $pr is a draft" >&2; exit 1; }
  if [ "$automerge" = 1 ]; then
    [ "$fork" = false ] || { echo "not automerging PR $pr: PR is from a fork" >&2; exit 1; }
    [ -n "$owner" ] && [ "$author" = "$owner" ] || { echo "not automerging PR $pr: author '${author:-}' is not '$owner'" >&2; exit 1; }
    [ "$has_automerge" = true ] || { echo "not automerging PR $pr: missing 'automerge' label" >&2; exit 1; }
  fi

  state="$(gh api "repos/$repo/commits/$sha/status" --jq "[.statuses[] | select(.context == \"$STATUS_CONTEXT\")] | first | .state // \"\"")" || exit 2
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
