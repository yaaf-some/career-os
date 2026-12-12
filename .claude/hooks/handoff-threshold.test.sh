#!/usr/bin/env bash
# Tests handoff-threshold.sh / .agents/hooks/handoff-threshold.py with fake transcripts.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
hook="$here/handoff-threshold.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export HANDOFF_HOOK_STATE_DIR="$tmp/state"

pass=0
fail=0

check() {
  local name="$1" want_sub="$2" got="$3"
  if [ "$want_sub" = "EMPTY" ]; then
    if [ -z "$got" ] || [ "$got" = "{}" ]; then
      pass=$((pass + 1)); echo "ok   $name"
    else
      fail=$((fail + 1)); echo "FAIL $name (wanted empty/{}, got: $got)"
    fi
    return
  fi
  if [[ "$got" == *"$want_sub"* ]]; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (wanted '$want_sub', got: $got)"
  fi
}

run_claude() {
  local event="$1" transcript="$2" session="$3" stop_active="${4:-false}"
  python3 -c 'import json,sys; print(json.dumps({"hook_event_name":sys.argv[1],"transcript_path":sys.argv[2],"session_id":sys.argv[3],"stop_hook_active":sys.argv[4]=="true"}))' \
    "$event" "$transcript" "$session" "$stop_active" | bash "$hook"
}

run_agy() {
  local event="$1" transcript="$2" conv="$3" cont="${4:-false}" reason="${5:-NO_TOOL_CALL}"
  python3 -c 'import json,sys; print(json.dumps({"hookEventName":sys.argv[1],"transcriptPath":sys.argv[2],"conversationId":sys.argv[3],"artifactDirectoryPath":sys.argv[6],"continuationActive":sys.argv[4]=="true","terminationReason":sys.argv[5]}))' \
    "$event" "$transcript" "$conv" "$cont" "$reason" "$tmp/agy" | bash "$hook"
}

# 1. Missing or malformed transcript fails open
check "missing transcript claude" EMPTY "$(run_claude UserPromptSubmit "$tmp/missing.jsonl" c1)"
check "missing transcript agy"    EMPTY "$(run_agy PreInvocation "$tmp/missing.jsonl" a1)"

# 2. Claude Code transcript below -> above -> debounce -> post-compaction reset -> re-trigger
ct="$tmp/claude.jsonl"
printf '{"type":"assistant","message":{"usage":{"input_tokens":5000,"cache_read_input_tokens":230000,"output_tokens":500}}}\n' > "$ct"
check "claude below 250k" EMPTY "$(run_claude PostToolUse "$ct" cs1)"

printf '{"type":"assistant","message":{"usage":{"input_tokens":3000,"cache_read_input_tokens":246000,"cache_creation_input_tokens":1500,"output_tokens":400}}}\n' >> "$ct"
check "claude crosses 250k on PostToolUse" '"hookEventName": "PostToolUse"' "$(run_claude PostToolUse "$ct" cs1)"
check "claude debounces second call"       EMPTY "$(run_claude UserPromptSubmit "$ct" cs1)"
check "claude debounces Stop after fire"    EMPTY "$(run_claude Stop "$ct" cs1 false)"

# Sidechain entry does not reset or double-trigger
printf '{"type":"assistant","isSidechain":true,"message":{"usage":{"input_tokens":500,"output_tokens":50}}}\n' >> "$ct"
check "claude ignores sidechain low entry" EMPTY "$(run_claude UserPromptSubmit "$ct" cs1)"

# Post-compaction drop (< 75% of 250k) clears debounce, then crossing again fires Stop
printf '{"type":"assistant","message":{"usage":{"input_tokens":4000,"cache_read_input_tokens":40000,"output_tokens":200}}}\n' >> "$ct"
check "claude resets after compaction" EMPTY "$(run_claude UserPromptSubmit "$ct" cs1)"

printf '{"type":"assistant","message":{"usage":{"input_tokens":10000,"cache_read_input_tokens":242000,"output_tokens":300}}}\n' >> "$ct"
check "claude Stop skips if stop_hook_active" EMPTY "$(run_claude Stop "$ct" cs1 true)"
check "claude Stop blocks once at 250k"      '"decision": "block"' "$(run_claude Stop "$ct" cs1 false)"

# 3. Antigravity / Gemini transcript format
at="$tmp/agy.jsonl"
printf '{"type":"PLANNER_RESPONSE","input_tokens":3000,"cache_read_tokens":200000,"output_tokens":400}\n' > "$at"
check "agy below 250k" EMPTY "$(run_agy PreInvocation "$at" ag1)"

printf '{"type":"GENERIC","content":"note"}\n' >> "$at"
printf '{"type":"PLANNER_RESPONSE","input_tokens":4000,"cache_read_tokens":246500,"output_tokens":600}\n' >> "$at"
check "agy PreInvocation injects systemMessage" '"injectSteps"' "$(run_agy PreInvocation "$at" ag1)"
check "agy debounces next PreInvocation"         EMPTY "$(run_agy PreInvocation "$at" ag1)"

# Stop on second conversation ag2 when continuationActive=true skips; false triggers once
check "agy Stop ignores continuationActive" EMPTY "$(run_agy Stop "$at" ag2 true NO_TOOL_CALL)"
check "agy Stop ignores USER_CANCELED"      EMPTY "$(run_agy Stop "$at" ag2 false USER_CANCELED)"
check "agy Stop continues at 250k"          '"decision": "continue"' "$(run_agy Stop "$at" ag2 false NO_TOOL_CALL)"
check "agy debounces after Stop"            EMPTY "$(run_agy PreInvocation "$at" ag2)"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
