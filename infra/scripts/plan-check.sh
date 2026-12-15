#!/usr/bin/env bash
# Plan check (ADR-046): reads `tofu show -json <plan>` on stdin and says whether the plan
# changes anything. It never fails a plan: since every plan that changes something waits
# for the owner, a destroy or replace is a warning at the top of the run summary instead.
# Only resource addresses and actions are read from the JSON; values are never printed.
#
# Prints exactly one line on stdout, `changes=true` or `changes=false`, for the workflow's
# GITHUB_OUTPUT; everything else (the warning, the address list) goes to stderr.
# Data reads and no-ops are not changes.
set -euo pipefail

plan="$(cat)"

changes="$(jq -r '[(.resource_changes // [])[]
    | select(.mode != "data")
    | select((.change.actions // []) != ["no-op"])] | length' <<< "$plan")"

destroys="$(jq -r '(.resource_changes // [])[]
    | select((.change.actions // []) | index("delete"))
    | "\(.address) \(.change.actions | join("/"))"' <<< "$plan")"

if [ -n "$destroys" ]; then
  echo "::warning::This plan destroys or replaces resources (listed at the top of the run summary). Read them before you approve." >&2
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    {
      echo '### Warning: this plan destroys or replaces'
      echo '```'
      echo "$destroys"
      echo '```'
    } >> "$GITHUB_STEP_SUMMARY"
  fi
  echo "$destroys" >&2
fi

if [ "$changes" -gt 0 ]; then
  echo "changes=true"
else
  echo "changes=false"
fi
