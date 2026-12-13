#!/usr/bin/env bash
# Proves, against the live repository, that the main ruleset does what ADR-041 says, using
# two throwaway PRs opened as the agent App. Neither PR gets auto-merge, so nothing can
# land even if the ruleset is broken:
#   - one touches a CODEOWNERS path: once CI Gate is green it must still be "blocked"
#     (waiting for the code owner review);
#   - one touches no CODEOWNERS path: once CI Gate is green it must be "clean".
# Both PRs are closed and their branches deleted on the way out (and any left by a cancelled
# earlier run are swept first). Needs GH_TOKEN (the App
# token: contents and pull requests write), REPO and RUN_ID. Run by ruleset-conformance.yml.
set -euo pipefail

: "${GH_TOKEN:?}" "${REPO:?}" "${RUN_ID:?}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tries="${CANARY_TRIES:-60}"   # 15 s each: up to 15 minutes for CI Gate
# Close every canary PR and delete every canary branch, whoever opened them: this run, or
# an earlier run that was cancelled before it could clean up. Runs first and on exit.
# shellcheck disable=SC2329  # runs from the EXIT trap below
sweep() {
  local n ref
  for n in $(gh api "repos/$REPO/pulls?state=open&per_page=100" \
      --jq '.[] | select(.head.ref | startswith("chore/ruleset-canary-")) | .number' 2> /dev/null || true); do
    gh api -X PATCH "repos/$REPO/pulls/$n" -f state=closed > /dev/null 2>&1 || true
  done
  for ref in $(gh api "repos/$REPO/git/matching-refs/heads/chore/ruleset-canary-" --jq '.[].ref' 2> /dev/null || true); do
    gh api -X DELETE "repos/$REPO/git/$ref" > /dev/null 2>&1 || true
  done
}
trap sweep EXIT
sweep

main_sha="$(gh api "repos/$REPO/git/ref/heads/main" --jq .object.sha)"

# open_canary <kind> <path in the repo>: sets last_pr to the new PR's number. Not run in a
# command substitution, so nothing it does is lost in a subshell.
last_pr=""
open_canary() {
  local kind="$1" path="$2" branch content
  branch="chore/ruleset-canary-$kind-$RUN_ID"
  gh api -X POST "repos/$REPO/git/refs" -f "ref=refs/heads/$branch" -f "sha=$main_sha" > /dev/null
  content="$(printf 'ruleset canary %s %s\n' "$kind" "$RUN_ID" | base64 | tr -d '\n')"
  gh api -X PUT "repos/$REPO/contents/$path" -f "message=chore: ruleset canary ($kind)" \
    -f "content=$content" -f "branch=$branch" > /dev/null
  last_pr="$(gh api "repos/$REPO/pulls" -f "title=chore: ruleset canary ($kind), closes itself" \
    -f "head=$branch" -f base=main \
    -f "body=Throwaway PR from Ruleset conformance (run $RUN_ID). It is closed automatically and never merged." \
    --jq .number)"
}

# wait_ci <pr> -> returns once CI Gate is green on the PR's head; fails on red or timeout
wait_ci() {
  local n="$1" sha result
  for _ in $(seq 1 "$tries"); do
    sha="$(gh api "repos/$REPO/pulls/$n" --jq .head.sha)"
    result="$(gh api "repos/$REPO/commits/$sha/check-runs?per_page=100" \
      --jq '[.check_runs[] | select(.name == "CI Gate")] | sort_by(.started_at) | last | .conclusion // ""')"
    case "$result" in
      success) return 0 ;;
      "") ;;
      *) echo "CI Gate on canary #$n finished as '$result': inconclusive." >&2; return 1 ;;
    esac
    sleep 15
  done
  echo "CI Gate on canary #$n did not finish in time: inconclusive." >&2
  return 1
}

# state_of <pr> -> mergeable_state once GitHub has computed it
state_of() {
  local n="$1" s
  for _ in $(seq 1 12); do
    s="$(gh api "repos/$REPO/pulls/$n" --jq '.mergeable_state // "unknown"')"
    [ "$s" != unknown ] && break
    sleep 10
  done
  echo "$s"
}

open_canary protected .github/canary/ruleset-canary.txt
protected_pr="$last_pr"
open_canary open .agents/runs/ruleset-canary/note.md
open_pr="$last_pr"
echo "Canaries: #$protected_pr (CODEOWNERS path), #$open_pr (no CODEOWNERS path)"

wait_ci "$protected_pr"
wait_ci "$open_pr"

# GitHub does not hold a PR for review when its author is the code owner (nobody else is
# left to ask), so a canary opened by the owner proves nothing. Refuse to give a verdict.
author="$(gh api "repos/$REPO/pulls/$protected_pr" --jq .user.login)"
if grep -qiE "(^|[[:space:]])@${author%\[bot\]}([[:space:]]|$)" "$here/../CODEOWNERS"; then
  echo "INCONCLUSIVE: the canary was opened by $author, a code owner. Run it as the agent App (ruleset-conformance.yml)."
  exit 3
fi

rc=0
for pair in "protected:$protected_pr" "open:$open_pr"; do
  kind="${pair%%:*}"; n="${pair##*:}"
  state="$(state_of "$n")"
  echo "#$n ($kind) mergeable_state=$state"
  bash "$here/ruleset.sh" verdict "$kind" "$state" || rc=1
done
exit "$rc"
