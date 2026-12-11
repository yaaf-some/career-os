#!/usr/bin/env bash
# The owner's PR approval covers the infra plan shown on that PR (ADR-033). Each PR plan
# records a fingerprint of what it would change in a commit status; the release plans
# again and applies without asking only when its fingerprint equals the one recorded on
# the commit the owner approved, recorded before that approval.
#
#   plan-approval.sh fingerprint
#       reads `tofu show -json <plan>` on stdin; prints the sha256 of the resource changes
#       (address, actions, before, after, unknowns; sorted, no-ops and data reads left
#       out), or "empty" when the plan changes nothing. One-way: the plan's values stay
#       out of the public status.
#   plan-approval.sh record <fingerprint>
#       prints the description the plan job writes in the commit status.
#   plan-approval.sh match <fingerprint> <trusted-creator> <approved-at>
#       reads commits/{approved sha}/statuses JSON on stdin; exits 0 if a success status
#       from <trusted-creator> in this context records the fingerprint and was created
#       at or before <approved-at> (the review's ISO time), so the owner saw it.
#   plan-approval.sh context
set -euo pipefail

context="infra-plan/approved-plan"

case "${1:-}" in
  fingerprint)
    changes="$(jq -cS '[(.resource_changes // [])[]
        | select(.mode != "data")
        | select((.change.actions // []) != ["no-op"])
        | {address, actions: .change.actions, before: .change.before,
           after: .change.after, after_unknown: .change.after_unknown}]
      | sort_by(.address)')"
    if [ "$changes" = "[]" ]; then
      echo empty
    else
      printf '%s' "$changes" | sha256sum | cut -d' ' -f1
    fi
    ;;
  record)
    echo "plan=${2:?fingerprint}"
    ;;
  match)
    fp="${2:?fingerprint}"
    creator="${3:?trusted creator login}"
    approved_at="${4:?approval time}"
    [ "$fp" != empty ] || exit 1
    jq -e --arg ctx "$context" --arg want "plan=$fp" --arg creator "$creator" --arg at "$approved_at" '
      any(.[]; .context == $ctx and .state == "success" and .creator.login == $creator
               and .description == $want and .created_at <= $at)' > /dev/null
    ;;
  context)
    echo "$context"
    ;;
  *)
    echo "usage: plan-approval.sh fingerprint | record <fp> | match <fp> <creator> <approved-at> | context" >&2
    exit 2
    ;;
esac
