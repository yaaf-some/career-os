#!/usr/bin/env bash
# Offline tests for scripts/devtools.sh (test pyramid / devtools).
set -euo pipefail

SELF_DIR="$(cd "$(dirname "$0")" && pwd)"
# shellcheck disable=SC1091
source "$SELF_DIR/devtools.sh"

FAIL=0
assert_eq() {
  local name="$1" want="$2" got="$3"
  if [ "$want" = "$got" ]; then
    echo "ok   $name"
  else
    echo "FAIL $name" >&2
    echo "  want: $want" >&2
    echo "  got:  $got" >&2
    FAIL=1
  fi
}

tmp="$(mktemp -d "${TMPDIR:-/tmp}/devtools-test.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

# 1. find_chrome_bin prefers CHROME_PATH when executable.
fake_chrome="$tmp/fake-chrome"
printf '#!/bin/sh\nexit 0\n' >"$fake_chrome"
chmod +x "$fake_chrome"
assert_eq "find_chrome_bin: uses executable CHROME_PATH" "$fake_chrome" "$(CHROME_PATH="$fake_chrome" find_chrome_bin)"

# 2. assert_safe_local_port refuses live ports 8080 and 8787, accepts 18100/18300.
assert_eq "port guard: 8080 refused" "2" "$(assert_safe_local_port 8080 >/dev/null 2>&1; echo $?)"
assert_eq "port guard: 8787 refused" "2" "$(assert_safe_local_port 8787 >/dev/null 2>&1; echo $?)"
assert_eq "port guard: non-numeric refused" "2" "$(assert_safe_local_port abc >/dev/null 2>&1; echo $?)"
assert_eq "port guard: 18100 allowed" "0" "$(assert_safe_local_port 18100 >/dev/null 2>&1; echo $?)"
assert_eq "port guard: 18300 allowed" "0" "$(assert_safe_local_port 18300 >/dev/null 2>&1; echo $?)"

# 3. resolve_live_url extracts Tailscale Serve URL for 127.0.0.1:8080.
sample_ts='{"Web":{"your-mac.example.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8080"}}}}}'
assert_eq "resolve_live_url: strips :443" "https://your-mac.example.ts.net" "$(resolve_live_url "$sample_ts")"

sample_ts_port='{"Web":{"your-mac.example.ts.net:8080":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8080"}}}}}'
assert_eq "resolve_live_url: preserves :8080" "https://your-mac.example.ts.net:8080" "$(resolve_live_url "$sample_ts_port")"

sample_ts_none='{"Web":{"your-mac.example.ts.net:5232":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:5232"}}}}}'
assert_eq "resolve_live_url: fails when 8080 not mapped" "1" "$(resolve_live_url "$sample_ts_none" >/dev/null 2>&1; echo $?)"

# 4. devtools_safe_flags always includes privacy flags and headless by default.
flags_headless="$(devtools_safe_flags "$fake_chrome" 0)"
assert_eq "safe flags: --isolated" "1" "$(printf '%s\n' "$flags_headless" | grep -c '^--isolated$')"
assert_eq "safe flags: --no-usage-statistics" "1" "$(printf '%s\n' "$flags_headless" | grep -c '^--no-usage-statistics$')"
assert_eq "safe flags: --no-performance-crux" "1" "$(printf '%s\n' "$flags_headless" | grep -c '^--no-performance-crux$')"
assert_eq "safe flags: --categoryWebauthn=true" "1" "$(printf '%s\n' "$flags_headless" | grep -c '^--categoryWebauthn=true$')"
assert_eq "safe flags: --categoryPwa=true" "1" "$(printf '%s\n' "$flags_headless" | grep -c '^--categoryPwa=true$')"
assert_eq "safe flags: --redactNetworkHeaders=true" "1" "$(printf '%s\n' "$flags_headless" | grep -c '^--redactNetworkHeaders=true$')"
assert_eq "safe flags: --executablePath" "1" "$(printf '%s\n' "$flags_headless" | grep -c "^--executablePath=${fake_chrome}$")"
assert_eq "safe flags: headless default" "1" "$(printf '%s\n' "$flags_headless" | grep -c '^--headless=true$')"

flags_headed="$(devtools_safe_flags "$fake_chrome" 1)"
assert_eq "safe flags: --headed omits --headless" "0" "$(printf '%s\n' "$flags_headed" | grep -c '^--headless=true$' || true)"

# 5. Fake local/live cleanup paths: stop is always called even when a check fails.
log_file="$tmp/devtools.log"
fake_dt="$tmp/fake-devtools"
cat >"$fake_dt" <<'EOF'
#!/bin/sh
echo "$*" >>"$DEVTOOLS_TEST_LOG"
case "$1" in
  list_console_messages)
    if [ "${DEVTOOLS_FORCE_ERR:-0}" = "1" ]; then
      echo "Error: boom"
    fi
    ;;
esac
exit 0
EOF
chmod +x "$fake_dt"

fake_node_dir="$tmp/node26/bin"
mkdir -p "$fake_node_dir"
cat >"$fake_node_dir/node" <<'EOF'
#!/bin/sh
echo "v26.13.1"
EOF
chmod +x "$fake_node_dir/node"

# Stub wait_readyz so no network is touched.
wait_readyz() { return 0; }

: >"$log_file"
rc=0
DEVTOOLS_TEST_LOG="$log_file" DEVTOOLS_FORCE_ERR=1 \
  CHROME_DEVTOOLS_BIN="$fake_dt" CHROME_PATH="$fake_chrome" \
  PATH="$fake_node_dir:$PATH" \
  cmd_live --url https://your-mac.example.ts.net >/dev/null 2>&1 || rc=$?
assert_eq "cmd_live: fails on console error" "1" "$rc"
assert_eq "cmd_live: forwards --isolated" "1" "$(grep -c -- '--isolated' "$log_file")"
assert_eq "cmd_live: always calls stop on failure" "1" "$(grep -c '^stop --sessionId career-os-live-' "$log_file")"

: >"$log_file"
rc=0
DEVTOOLS_TEST_LOG="$log_file" DEVTOOLS_FORCE_ERR=0 \
  CHROME_DEVTOOLS_BIN="$fake_dt" CHROME_PATH="$fake_chrome" \
  PATH="$fake_node_dir:$PATH" \
  cmd_local --port 18300 --no-server >/dev/null 2>&1 || rc=$?
assert_eq "cmd_local: passes with fake devtools" "0" "$rc"
assert_eq "cmd_local: always calls stop on success" "1" "$(grep -c '^stop --sessionId career-os-local-' "$log_file")"

exit "$FAIL"
