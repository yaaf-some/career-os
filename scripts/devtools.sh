#!/usr/bin/env bash
# Privacy-hardened wrapper around chrome-devtools-mcp CLI (`chrome-devtools`, test pyramid / devtools).
# Bash 3.2 compatible (macOS /bin/bash).
#
#   scripts/devtools.sh doctor
#   scripts/devtools.sh local [--port 18100] [--headed] [--no-seed] [--no-server] [--lighthouse] [--screenshots]
#   scripts/devtools.sh live [--url https://...] [--headed] [--screenshots]
#   scripts/devtools.sh exec [--sessionId UUID] <chrome-devtools args...>
#
# Sourcing this file (for tests) defines functions and runs nothing.
set -uo pipefail

DEVTOOLS_PKG="${CHROME_DEVTOOLS_PKG:-chrome-devtools-mcp@1.15.0}"
DEVTOOLS_SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
DEVTOOLS_REPO_ROOT="$(cd "$DEVTOOLS_SELF_DIR/.." && pwd)"

# shellcheck disable=SC1091
source "$DEVTOOLS_SELF_DIR/lib/node26.sh"

export CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1

# Finds a Chrome binary: CHROME_PATH -> Google Chrome stable -> Beta -> Canary -> Playwright fallback.
find_chrome_bin() {
  if [ -n "${CHROME_PATH:-}" ] && [ -x "$CHROME_PATH" ]; then
    printf '%s\n' "$CHROME_PATH"
    return 0
  fi
  local c
  for c in \
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta" \
    "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary"; do
    if [ -x "$c" ]; then
      printf '%s\n' "$c"
      return 0
    fi
  done
  local pw_root="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Library/Caches/ms-playwright}"
  if [ -d "$pw_root" ]; then
    local found
    found="$(find "$pw_root" -type f \( -name "Google Chrome for Testing" -o -name "chrome" \) -perm -111 2>/dev/null | sort | tail -n 1)"
    if [ -n "$found" ] && [ -x "$found" ]; then
      printf '%s\n' "$found"
      return 0
    fi
  fi
  echo "No Chrome binary found (checked CHROME_PATH, /Applications/Google Chrome*.app, and ms-playwright cache)" >&2
  return 1
}

# Refuses live app / AI bridge ports so throwaway checks never collide with live services.
assert_safe_local_port() {
  local port="${1:-}"
  case "$port" in
    "" | *[!0-9]*)
      echo "Invalid port: '${port}'" >&2
      return 2
      ;;
    8080 | 8787)
      echo "Refusing port $port: reserved for the live Career OS stack (use 18100/18300)" >&2
      return 2
      ;;
  esac
  return 0
}

# Resolves the live Tailscale Serve HTTPS URL targeting 127.0.0.1:8080 from `tailscale serve status --json`.
resolve_live_url() {
  local ts_json="${1:-}"
  if [ -z "$ts_json" ]; then
    if ! command -v tailscale >/dev/null 2>&1; then
      echo "tailscale CLI not found; pass --url https://<host>.<tailnet>.ts.net" >&2
      return 1
    fi
    ts_json="$(tailscale serve status --json 2>/dev/null || true)"
  fi
  if [ -z "$ts_json" ]; then
    echo "Could not read tailscale serve status; pass --url explicitly" >&2
    return 1
  fi
  python3 -c '
import json, sys
data = json.loads(sys.stdin.read())
web = data.get("Web") or {}
for hostport, cfg in web.items():
    handlers = (cfg or {}).get("Handlers") or {}
    for path, h in handlers.items():
        proxy = (h or {}).get("Proxy") or ""
        if "127.0.0.1:8080" in proxy or "localhost:8080" in proxy:
            host = hostport[:-4] if hostport.endswith(":443") else hostport
            suffix = "" if path in ("", "/") else path.rstrip("/")
            print(f"https://{host}{suffix}")
            sys.exit(0)
sys.exit(1)
' <<<"$ts_json" 2>/dev/null || {
    echo "No tailscale serve handler found for 127.0.0.1:8080; pass --url explicitly" >&2
    return 1
  }
}

# Prints the forced privacy/safety flags for `chrome-devtools start`, one per line.
devtools_safe_flags() {
  local chrome_bin="$1"
  local headed="${2:-0}"
  printf '%s\n' \
    "--isolated" \
    "--no-usage-statistics" \
    "--no-performance-crux" \
    "--categoryWebauthn=true" \
    "--categoryPwa=true" \
    "--redactNetworkHeaders=true" \
    "--executablePath=$chrome_bin"
  if [ "$headed" = "0" ]; then
    printf '%s\n' "--headless=true"
  fi
}

# Runs `chrome-devtools` from PATH or falls back to pinned npx package.
run_devtools() {
  if [ -n "${CHROME_DEVTOOLS_BIN:-}" ]; then
    "$CHROME_DEVTOOLS_BIN" "$@"
  elif command -v chrome-devtools >/dev/null 2>&1; then
    chrome-devtools "$@"
  else
    npx --yes --package="$DEVTOOLS_PKG" chrome-devtools "$@"
  fi
}

wait_readyz() {
  local base_url="$1"
  local tries="${2:-60}"
  local i
  for i in $(seq 1 "$tries"); do
    if curl -fsS "${base_url}/readyz" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  echo "Timed out waiting for ${base_url}/readyz" >&2
  return 1
}

check_routes() {
  local base_url="$1"
  local session_id="$2"
  local do_screenshots="$3"
  local do_lighthouse="$4"
  local shot_prefix="$5"
  local shot_dir="$DEVTOOLS_REPO_ROOT/e2e/artifacts"
  [ "$do_screenshots" = "1" ] && mkdir -p "$shot_dir"

  local routes=("/" "/new" "/saved" "/profile" "/sources" "/ai" "/settings")
  local viewports=("desktop:1280x800" "mobile:390x844x2,mobile,touch")
  local schemes=("light" "dark")

  local vp_spec vp_name vp_val scheme route safe_route
  for vp_spec in "${viewports[@]}"; do
    vp_name="${vp_spec%%:*}"
    vp_val="${vp_spec#*:}"
    for scheme in "${schemes[@]}"; do
      run_devtools emulate 0 --sessionId "$session_id" --viewport "$vp_val" --colorScheme "$scheme" >/dev/null || return 1
      for route in "${routes[@]}"; do
        run_devtools navigate_page 0 --sessionId "$session_id" --type url --url "${base_url}${route}" >/dev/null || return 1
        local errs
        errs="$(run_devtools list_console_messages 0 --sessionId "$session_id" --types error 2>&1 || true)"
        if printf '%s\n' "$errs" | grep -qiE 'error:|uncaught|failed to load'; then
          echo "Console error on ${route} (${vp_name}/${scheme})" >&2
          return 1
        fi
        local net
        net="$(run_devtools list_network_requests 0 --sessionId "$session_id" 2>&1 || true)"
        if printf '%s\n' "$net" | grep -q 'csp-report'; then
          echo "CSP report triggered on ${route} (${vp_name}/${scheme})" >&2
          return 1
        fi
        if [ "$do_screenshots" = "1" ]; then
          safe_route="${route#/}"
          [ -z "$safe_route" ] && safe_route="today"
          run_devtools take_screenshot 0 --sessionId "$session_id" \
            --filePath "${shot_dir}/${shot_prefix}-${safe_route}-${vp_name}-${scheme}.png" >/dev/null || return 1
        fi
      done
    done
  done

  if [ "$do_lighthouse" = "1" ]; then
    run_devtools navigate_page 0 --sessionId "$session_id" --type url --url "${base_url}/" >/dev/null || return 1
    run_devtools lighthouse_audit 0 --sessionId "$session_id" >/dev/null || return 1
  fi
  return 0
}

cmd_doctor() {
  PATH="$(pin_node_26_path "$PATH")"
  export PATH
  require_node_26 || return 1
  local chrome_bin
  chrome_bin="$(find_chrome_bin)" || return 1
  echo "Chrome: $chrome_bin"
  echo "chrome-devtools: $(run_devtools --version 2>/dev/null || echo unavailable)"
  run_devtools status || true
}

cmd_local() {
  local port=18100 headed=0 do_seed=1 do_server=1 do_lighthouse=0 do_screenshots=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --port) port="${2:-}"; shift 2 ;;
      --headed) headed=1; shift ;;
      --no-seed) do_seed=0; shift ;;
      --no-server) do_server=0; shift ;;
      --lighthouse) do_lighthouse=1; shift ;;
      --screenshots) do_screenshots=1; shift ;;
      *) echo "Unknown flag for local: $1" >&2; return 2 ;;
    esac
  done
  assert_safe_local_port "$port" || return $?
  PATH="$(pin_node_26_path "$PATH")"
  export PATH
  require_node_26 || return 1
  local chrome_bin
  chrome_bin="$(find_chrome_bin)" || return 1

  local session_id="career-os-local-$$"
  local server_pid=""
  cleanup_local() {
    run_devtools stop --sessionId "$session_id" >/dev/null 2>&1 || true
    if [ -n "$server_pid" ]; then
      kill "$server_pid" >/dev/null 2>&1 || true
      wait "$server_pid" >/dev/null 2>&1 || true
    fi
  }
  trap cleanup_local EXIT

  local base_url="http://127.0.0.1:${port}"
  if [ "$do_server" = "1" ]; then
    bash "$DEVTOOLS_REPO_ROOT/e2e/run-local.sh" "$port" >/dev/null 2>&1 &
    server_pid=$!
    wait_readyz "$base_url" 60 || return 1
    if [ "$do_seed" = "1" ] && [ -x "$DEVTOOLS_REPO_ROOT/e2e/seed.sh" ]; then
      bash "$DEVTOOLS_REPO_ROOT/e2e/seed.sh" "$base_url" >/dev/null || return 1
    fi
  else
    wait_readyz "$base_url" 15 || return 1
  fi

  local flags=() line
  while IFS= read -r line; do flags+=("$line"); done < <(devtools_safe_flags "$chrome_bin" "$headed")
  run_devtools start --sessionId "$session_id" "${flags[@]}" >/dev/null || return 1
  check_routes "$base_url" "$session_id" "$do_screenshots" "$do_lighthouse" "devtools-local"
  local rc=$?
  cleanup_local
  trap - EXIT
  return $rc
}

cmd_live() {
  local url="" headed=0 do_screenshots=0
  while [ $# -gt 0 ]; do
    case "$1" in
      --url) url="${2:-}"; shift 2 ;;
      --headed) headed=1; shift ;;
      --screenshots) do_screenshots=1; shift ;;
      *) echo "Unknown flag for live: $1" >&2; return 2 ;;
    esac
  done
  PATH="$(pin_node_26_path "$PATH")"
  export PATH
  require_node_26 || return 1
  local chrome_bin
  chrome_bin="$(find_chrome_bin)" || return 1
  if [ -z "$url" ]; then
    url="$(resolve_live_url)" || return 1
  fi
  url="${url%/}"
  wait_readyz "$url" 15 || return 1

  local session_id="career-os-live-$$"
  cleanup_live() {
    run_devtools stop --sessionId "$session_id" >/dev/null 2>&1 || true
  }
  trap cleanup_live EXIT

  local flags=() line
  while IFS= read -r line; do flags+=("$line"); done < <(devtools_safe_flags "$chrome_bin" "$headed")
  run_devtools start --sessionId "$session_id" "${flags[@]}" >/dev/null || return 1
  # Strictly read-only navigation + console/CSP checks; never prints page content or clicks mutating controls.
  check_routes "$url" "$session_id" "$do_screenshots" "0" "devtools-live"
  local rc=$?
  cleanup_live
  trap - EXIT
  return $rc
}

cmd_exec() {
  PATH="$(pin_node_26_path "$PATH")"
  export PATH
  require_node_26 >/dev/null || return 1
  run_devtools "$@"
}

main() {
  local sub="${1:-}"
  shift || true
  case "$sub" in
    doctor) cmd_doctor "$@" ;;
    local) cmd_local "$@" ;;
    live) cmd_live "$@" ;;
    exec) cmd_exec "$@" ;;
    *)
      echo "Usage: scripts/devtools.sh {doctor|local|live|exec} [args...]" >&2
      return 2
      ;;
  esac
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
