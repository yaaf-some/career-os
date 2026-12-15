#!/usr/bin/env bash
# Builds the Worker's SERVICE_CLIENTS map from Cloudflare's own list of Access service
# tokens, so the map is never stored (ADR-047). Reads the List Access service tokens
# response on stdin (names and client IDs only; the API never returns a secret) and prints
# {"<client id>": "widget" | "operator"} for the tokens named career-os-widget and
# career-os-operator. Any other token gets no role: the Worker lets in only these IDs,
# plus Deploy's health token, which the workflow adds as "health".
# Exits non-zero on input that is not a successful list.
set -euo pipefail

jq -ce '
  if (.success == true and (.result | type) == "array") then
    [.result[]
      | select((.client_id // "") != "")
      | if .name == "career-os-widget" then {key: .client_id, value: "widget"}
        elif .name == "career-os-operator" then {key: .client_id, value: "operator"}
        else empty end]
    | from_entries
  else error("not a list of service tokens") end
'
