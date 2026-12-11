#!/usr/bin/env bash
# An owner approval carries over an update that leaves the PR's own change as it was
# (ADR-032, ADR-034): a rebase onto a newer main, a merge of main into the branch, or a
# PR that sat on another PR's branch moving onto main after that PR merged. Risk Gate
# and Deploy both decide it from git objects alone, by comparing patch-ids
# (git patch-id --stable: the diff without line numbers or whitespace). Nothing a PR
# can write, such as a commit status, takes part.
#
#   approved-diff.sh patch-id <base-sha> <head-sha>
#       in a git checkout that has both commits: prints the patch-id of the PR's change,
#       the diff from merge-base(base, head) to head. Prints "empty" for no change.
#   approved-diff.sh approval <owner> <issue-events-file> < pulls/{n}/reviews JSON
#       prints the commit of the owner's approval that still stands, or exits non-zero. The
#       owner's latest decisive review (approved, changes requested or dismissed) counts
#       if it approves, or if it approved and someone other than the owner dismissed it:
#       GitHub dismisses an approval itself, in the pusher's name, whenever a push moves
#       the PR's merge base, even when the PR's own change is the same. Whether that
#       change is the same is for `carries` to decide. An owner who dismisses their own
#       approval has withdrawn it. <issue-events-file> holds issues/{n}/events JSON
#       (one array, or several pages as arrays).
#   approved-diff.sh carries <base-sha> <approved-sha> <head-sha> [<landed-head>...]
#       exits 0 if the PR's change at <head-sha> (from merge-base(base, head)) is the
#       change the owner approved at <approved-sha>, measured either from
#       merge-base(base, approved) or from a <landed-head>: the final commit of a PR
#       already merged to main that <approved-sha> was built on (a PR below it, stacked
#       or not). That PR's change reached main through its own gates, so only what the
#       approved commit adds on top of it is this PR's. Prints which one matched.
set -euo pipefail

patch_id() {
  local id
  id="$(git diff --no-color --no-ext-diff "$1" "$2" | git patch-id --stable | cut -d' ' -f1)"
  echo "${id:-empty}"
}

case "${1:-}" in
  patch-id)
    base="${2:?base sha}"
    head="${3:?head sha}"
    patch_id "$(git merge-base "$base" "$head")" "$head"
    ;;
  approval)
    owner="${2:?owner login}"
    events="${3:?issue events file}"
    jq -e -r --arg owner "$owner" --slurpfile pages "$events" '
      ([ $pages[] | if type == "array" then .[] else . end ]) as $events
      | ([ .[] | select(.user.login == $owner and (.state == "APPROVED" or .state == "CHANGES_REQUESTED" or .state == "DISMISSED")) ] | last) as $r
      | if $r == null then empty
        elif $r.state == "APPROVED" then $r.commit_id
        elif $r.state == "DISMISSED" then
          ([ $events[] | select(.event == "review_dismissed" and .dismissed_review.review_id == $r.id) ] | last) as $d
          | if $d != null
              and (($d.dismissed_review.state // "") | ascii_downcase) == "approved"
              and (($d.actor.login // "") != "")
              and $d.actor.login != $owner
            then $r.commit_id else empty end
        else empty end'
    ;;
  carries)
    base="${2:?base sha}"
    approved="${3:?approved sha}"
    head="${4:?head sha}"
    shift 4
    want="$(patch_id "$(git merge-base "$base" "$head")" "$head")"
    [ "$want" != empty ] || exit 1
    if [ "$(patch_id "$(git merge-base "$base" "$approved")" "$approved")" = "$want" ]; then
      echo "same change as approved, measured from the merge base"
      exit 0
    fi
    for landed in "$@"; do
      if git merge-base --is-ancestor "$landed" "$approved" 2> /dev/null; then
        from="$landed"
      else
        # The merged PR's branch moved on after the approval (main merged into it,
        # #355 on Dec 11), so measure from the last commit of it the approval was
        # built on. It must be a commit of that PR's branch, not of the base branch.
        from="$(git merge-base "$landed" "$approved" 2> /dev/null)" || continue
        [ -n "$from" ] || continue
        if git merge-base --is-ancestor "$from" "$base" 2> /dev/null; then continue; fi
      fi
      if [ "$(patch_id "$from" "$approved")" = "$want" ]; then
        echo "same change as approved, measured from ${from:0:12}, on the merged PR it was built on"
        exit 0
      fi
    done
    exit 1
    ;;
  *)
    echo "usage: approved-diff.sh patch-id <base> <head> | approval <owner> <events-file> | carries <base> <approved> <head> [<landed-head>...]" >&2
    exit 2
    ;;
esac
