#!/usr/bin/env bash
# Release provenance (ADR-041): before Deploy ships a commit from main, check that it came
# in through a merged pull request. The ruleset already requires a PR, CI Gate and, on a
# protected path, the owner review, so this only catches a commit that got to main some
# other way. Pure step, no network: the workflow fetches the JSON and pipes it in.
#
#   release-provenance.sh pr <commit-sha>            < commits/{sha}/pulls JSON
#       prints "<pr number> <pr head sha>" for the one merged PR to main whose merge
#       commit is <commit-sha>; exits 1 (with the reason on stderr) if there is none.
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
  *)
    echo "usage: release-provenance.sh pr <sha>" >&2
    exit 2
    ;;
esac
