#!/usr/bin/env bash
# Plan gate: reads `tofu show -json <plan>` on stdin and fails when the plan destroys
# or replaces a resource, unless this is a pull request carrying the allow-destroy label.
# Only resource addresses and actions are read from the JSON; values are never printed.
#
# Environment:
#   EVENT        the GitHub event name (pull_request, push, workflow_dispatch)
#   PR_LABELS    a JSON array of the pull request's label names ("[]" or "null" if none)
# Exit status: 0 = pass, 1 = destroy or replace without the label.
set -euo pipefail

EVENT="${EVENT:-}"
PR_LABELS="${PR_LABELS:-[]}"

destroys="$(jq -r '.resource_changes[]? | select(.change.actions | index("delete")) | "\(.address) \(.change.actions | join("/"))"')"

if [ -z "$destroys" ]; then
  echo "Plan gate: nothing is destroyed or replaced."
  exit 0
fi

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo '### Plan gate: this plan destroys or replaces'
    echo '```'
    echo "$destroys"
    echo '```'
  } >> "$GITHUB_STEP_SUMMARY"
fi

if [ "$EVENT" != "pull_request" ]; then
  echo "On main the apply job still needs the owner's approval; reading this list is the check:"
  echo "$destroys"
  exit 0
fi

if echo "$PR_LABELS" | jq -e 'index("allow-destroy")' > /dev/null 2>&1; then
  echo "Destroy or replace allowed by the allow-destroy label:"
  echo "$destroys"
  exit 0
fi

echo "::error::The plan destroys or replaces resources (listed in the job summary). Add the allow-destroy label if this is intended; adding it runs the plan again."
echo "$destroys"
exit 1
