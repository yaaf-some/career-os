# Shared Node 26 PATH pinning and version check for scripts/ci-local.sh and scripts/devtools.sh.
# Bash 3.2 compatible (macOS /bin/bash).

# Prints PATH with a host Node 26 bin dir prepended ahead of /opt/homebrew/bin:
# fnm v26.13.1 (matching Dockerfile), else newest fnm v26.*, else Homebrew node@26.
# Usage: pin_node_26_path [base_path [fnm_dir [brew_node26_bin]]]
pin_node_26_path() {
  local base_path="${1-$PATH}"
  local fnm_dir="${2-${FNM_DIR:-$HOME/.local/share/fnm}}"
  local brew_bin="${3-/opt/homebrew/opt/node@26/bin}"
  local node_bin=""

  if [ -n "$fnm_dir" ]; then
    if [ -x "$fnm_dir/node-versions/v26.13.1/installation/bin/node" ]; then
      node_bin="$fnm_dir/node-versions/v26.13.1/installation/bin"
    elif [ -d "$fnm_dir/node-versions" ]; then
      local d
      node_bin="$(
        for d in "$fnm_dir/node-versions"/v26.*/installation/bin; do
          if [ -x "$d/node" ]; then printf '%s\n' "$d"; fi
        done | sort -V | tail -n 1
      )"
    fi
  fi

  if [ -z "$node_bin" ] && [ -n "$brew_bin" ] && [ -x "$brew_bin/node" ]; then
    node_bin="$brew_bin"
  fi

  if [ -z "$node_bin" ]; then
    printf '%s' "$base_path"
    return 0
  fi

  case "$base_path" in
    "$node_bin" | "$node_bin":*)
      printf '%s' "$base_path"
      ;;
    *)
      local stripped="" part rest="$base_path"
      while [ -n "$rest" ]; do
        case "$rest" in
          *:*) part="${rest%%:*}"; rest="${rest#*:}" ;;
          *) part="$rest"; rest="" ;;
        esac
        [ "$part" = "$node_bin" ] && continue
        stripped="${stripped:+$stripped:}$part"
      done
      printf '%s' "$node_bin${stripped:+:$stripped}"
      ;;
  esac
}

require_node_26() {
  hash -r 2>/dev/null || true
  local node_path ver
  node_path="$(command -v node 2>/dev/null || true)"
  if [ -z "$node_path" ]; then
    echo "Node 26 is required (expected ^v26.), but 'node' was not found on PATH" >&2
    return 1
  fi
  if ! ver="$("$node_path" -v 2>/dev/null)"; then
    echo "Node 26 is required (expected ^v26.), but 'node -v' failed ($node_path)" >&2
    return 1
  fi
  if [[ ! "$ver" =~ ^v26\. ]]; then
    echo "Node 26 is required (expected ^v26., matching Dockerfile), got '${ver:-unknown}' ($node_path)" >&2
    return 1
  fi
  echo "Using Node $ver ($node_path)"
}
