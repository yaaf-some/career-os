#!/usr/bin/env bash
# Builds SERVICE_CLIENTS JSON from Cloudflare Access service tokens (JSON on stdin)
# by matching the known token names (`career-os-widget` -> "widget",
# `career-os-operator` -> "operator"), so client IDs need not be stored in GitHub.
set -euo pipefail

jq -ce '
  [(.result // .)[]?
   | select(.client_id != null)
   | if .name == "career-os-widget" then {key: .client_id, value: "widget"}
     elif .name == "career-os-operator" then {key: .client_id, value: "operator"}
     else empty end]
  | from_entries
'
