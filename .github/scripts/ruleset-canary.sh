#!/usr/bin/env bash
# Proves, against the live repository, that the main ruleset does what ADR-041 says, using
# two throwaway PRs opened as the agent App. Neither PR gets auto-merge, so nothing can
# land even if the ruleset is broken:
#   - one touches a CODEOWNERS path: once CI Gate is green it must still be "blocked"
#     (waiting for the code owner review);
#   - one touches no CODEOWNERS path: once CI Gate is green it must be "clean".
# Both PRs are closed and their branches deleted on the way out. Needs GH_TOKEN (the App
# token: contents and pull requests write), REPO and RUN_ID. Run by ruleset-conformance.yml.
set -euo pipefail

: "${GH_TOKEN:?}" "${REPO:?}" "${RUN_ID:?}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tries="${CANARY_TRIES:-60}"   # 15 s each: up to 15 minutes for CI Gate
branches=()
prs=()

# shellcheck disable=SC2329  # runs from the EXIT trap below
cleanup() {
  local n b
  for n in "${prs[@]+"${prs[@]}"}"; do
    gh api -X PATCH "repos/$REPO/pulls/$n" -f state=closed > /dev/null 2>&1 || true
  done
  for b in "${branches[@]+"${branches[@]}"}"; do
    gh api -X DELETE "repos/$REPO/git/refs/heads/$b" > /dev/null 2>&1 || true
  done
}
trap cleanup EXIT

main_sha="$(gh api "repos/$REPO/git/ref/heads/main" --jq .object.sha)"

# open_canary <kind> <path in the repo> -> prints the PR number
open_canary() {
  local kind="$1" path="$2" branch content number
  branch="chore/ruleset-canary-$kind-$RUN_ID"
  gh api -X POST "repos/$REPO/git/refs" -f "ref=refs/heads/$branch" -f "sha=$main_sha" > /dev/null
  branches+=("$branch")
  content="$(printf 'ruleset canary %s %s\n' "$kind" "$RUN_ID" | base64 | tr -d '\n')"
  gh api -X PUT "repos/$REPO/contents/$path" -f "message=chore: ruleset canary ($kind)" \
    -f "content=$content" -f "branch=$branch" > /dev/null
  number="$(gh api "repos/$REPO/pulls" -f "title=chore: ruleset canary ($kind), closes itself" \
    -f "head=$branch" -f base=main \
    -f "body=Throwaway PR from Ruleset conformance (run $RUN_ID). It is closed automatically and never merged." \
    --jq .number)"
  prs+=("$number")
  echo "$number"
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

protected_pr="$(open_canary protected .github/canary/ruleset-canary.txt)"
open_pr="$(open_canary open .agents/runs/ruleset-canary/note.md)"
echo "Canaries: #$protected_pr (CODEOWNERS path), #$open_pr (no CODEOWNERS path)"

wait_ci "$protected_pr"
wait_ci "$open_pr"

rc=0
for pair in "protected:$protected_pr" "open:$open_pr"; do
  kind="${pair%%:*}"; n="${pair##*:}"
  state="$(state_of "$n")"
  echo "#$n ($kind) mergeable_state=$state"
  bash "$here/ruleset.sh" verdict "$kind" "$state" || rc=1
done
exit "$rc"
