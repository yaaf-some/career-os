#!/usr/bin/env bash
# An owner approval carries over a rebase that leaves the PR's change as it was
# (ADR-032): restacking a stack after the PR below it merges, or rebasing a PR onto a
# newer main. GitHub keeps such an approval itself; Risk Gate and Deploy check it too,
# by comparing the change's patch-id (git patch-id --stable: the diff without line
# numbers or whitespace) with the one Risk Gate recorded when the owner approved.
#
#   approved-diff.sh patch-id <base-sha> <head-sha>
#       in a git checkout that has both commits: prints the patch-id of the PR's change,
#       the diff from merge-base(base, head) to head. Prints "empty" for no change.
#   approved-diff.sh record <pr> <patch-id>
#       prints the description Risk Gate writes in the commit status on the approved commit.
#   approved-diff.sh match <pr> <patch-id> <trusted-creator>
#       reads commits/{approved sha}/statuses JSON on stdin; exits 0 if a status from
#       <trusted-creator> in context risk-gate/approved-diff records this PR and patch-id.
set -euo pipefail

context="risk-gate/approved-diff"

case "${1:-}" in
  patch-id)
    base="${2:?base sha}"
    head="${3:?head sha}"
    mb="$(git merge-base "$base" "$head")"
    id="$(git diff --no-color --no-ext-diff "$mb" "$head" | git patch-id --stable | cut -d' ' -f1)"
    echo "${id:-empty}"
    ;;
  record)
    echo "pr=${2:?pr} patch=${3:?patch-id}"
    ;;
  match)
    pr="${2:?pr}"
    patch="${3:?patch-id}"
    creator="${4:?trusted creator login}"
    [ "$patch" != empty ] || exit 1
    jq -e --arg ctx "$context" --arg want "pr=$pr patch=$patch" --arg creator "$creator" '
      any(.[]; .context == $ctx and .state == "success" and .creator.login == $creator and .description == $want)' > /dev/null
    ;;
  context)
    echo "$context"
    ;;
  *)
    echo "usage: approved-diff.sh patch-id <base> <head> | record <pr> <patch> | match <pr> <patch> <creator> | context" >&2
    exit 2
    ;;
esac
