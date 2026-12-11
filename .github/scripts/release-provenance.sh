#!/usr/bin/env bash
# Release provenance: the owner's PR approval is the only approval a release needs
# (ADR-032), so before Deploy ships a commit from main, check that it came in through
# a merged pull request and, for a high-risk release, that the owner's latest review
# approved that PR's final commit. Pure steps, no network: the workflow fetches the
# JSON from the GitHub API and pipes it in, so both checks can be tested offline.
#
#   release-provenance.sh pr <commit-sha>            < commits/{sha}/pulls JSON
#       prints "<pr number> <pr head sha>" for the one merged PR to main whose merge
#       commit is <commit-sha>; exits 1 (with the reason on stderr) if there is none.
#   release-provenance.sh approved <owner> <head-sha> < pulls/{n}/reviews JSON
#       exits 0 if <owner>'s latest decisive review (approved, changes requested or
#       dismissed) is an approval of <head-sha>; exits 1 otherwise.
set -euo pipefail

cmd="${1:-}"
case "$cmd" in
  pr)
    sha="${2:?commit sha}"
    found="$(jq -r --arg sha "$sha" '
      [ .[] | select(.merged_at != null and .base.ref == "main" and .merge_commit_sha == $sha) ]
      | if length == 1 then "\(.[0].number) \(.[0].head.sha)" else "" end')"
    if [ -z "$found" ]; then
      echo "Commit ${sha:0:12} is not the merge of exactly one merged pull request to main." >&2
      exit 1
    fi
    echo "$found"
    ;;
  approved)
    owner="${2:?owner login}"
    head="${3:?head sha}"
    jq -e --arg owner "$owner" --arg head "$head" '
      [ .[] | select(.user.login == $owner and (.state == "APPROVED" or .state == "CHANGES_REQUESTED" or .state == "DISMISSED")) ]
      | last
      | . != null and .state == "APPROVED" and .commit_id == $head' > /dev/null
    ;;
  *)
    echo "usage: release-provenance.sh pr <sha> | approved <owner> <head-sha>" >&2
    exit 2
    ;;
esac
