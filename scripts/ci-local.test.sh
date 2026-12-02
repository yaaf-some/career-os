#!/usr/bin/env bash
# Tests for scripts/ci-local.sh and scripts/pii-scan.sh. No network, no Docker.
set -uo pipefail
cd "$(dirname "$0")/.."
# shellcheck disable=SC1091
source scripts/ci-local.sh

fail=0
assert_eq() { # name expected actual
  if [ "$2" != "$3" ]; then echo "FAIL $1: expected '$2', got '$3'"; fail=1; else echo "ok   $1"; fi
}
stacks() { printf '%s\n' "$@" | select_stacks | tr '\n' ' ' | sed 's/ $//'; }

assert_eq "docs only runs only the security checks" "security" "$(stacks docs/trust.md README.md)"
assert_eq "no changes still runs security" "security" "$(printf '' | select_stacks | tr '\n' ' ' | sed 's/ $//')"
assert_eq "rust change also builds the app image" "security rust docker-app" "$(stacks crates/api/src/a.rs)"
assert_eq "ai-bridge crate" "security rust ai-bridge docker-app" "$(stacks crates/ai-bridge/src/main.rs)"
assert_eq "web change builds the app image" "security web docker-app" "$(stacks web/src/App.tsx)"
assert_eq "scanner change builds the scanner image" "security scanner docker-scanner" "$(stacks scanner/src/server.mjs)"
assert_eq "compose change scans every image" "security docker-app docker-scanner docker-thirdparty" "$(stacks docker-compose.yml)"
assert_eq "trivy ignore files scan third-party images" "security ai-bridge docker-thirdparty" "$(stacks deploy/trivy/litestream.trivyignore)"
assert_eq "workflow change lints workflows" "security workflows" "$(stacks .github/workflows/x.yml)"
assert_eq "script change runs the script tests" "security scripts" "$(stacks scripts/ci-local.sh)"

long="$(printf 'x%.0s' $(seq 1 200))"
assert_eq "status description is cut to 140" "140" "$(describe "$long" | wc -c | tr -d ' ')"
assert_eq "short description unchanged" "Passed: rust in 2m" "$(describe 'Passed: rust in 2m')"

# Samples are built from pieces so this file does not trip the scan itself.
# --- pii-scan.sh in a scratch repo -------------------------------------------
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp" "${deny:-}"' EXIT
(
  cd "$tmp" && git init -q . && git config user.email a@example.com && git config user.name t
  echo base >base.txt && git add . && git commit -q -m base && git branch -M main
  git update-ref refs/remotes/origin/main HEAD
) >/dev/null
scan() { (cd "$tmp" && CAREER_OS_PII_DENYLIST="${DENY:-/nonexistent}" "$OLDPWD/scripts/pii-scan.sh" origin/main >/dev/null 2>&1; echo $?); }

printf 'mail you@example.com or host your-mac-mini.your-tailnet.ts.net\n' >"$tmp/ok.txt"
assert_eq "placeholders pass" "0" "$(scan)"
at='@'
printf 'owner is jane.doe%sgmail.com\n' "$at" >"$tmp/bad.txt"
assert_eq "a real-looking email fails" "1" "$(scan)"
rm "$tmp/bad.txt"
printf 'reach me on foo.tailabc123.%s\n' 'ts.net' >"$tmp/bad.txt"
assert_eq "a tailnet name fails" "1" "$(scan)"
rm "$tmp/bad.txt"
printf 'call 415-555-%s\n' '0134' >"$tmp/bad.txt"
assert_eq "a phone number fails" "1" "$(scan)"
rm "$tmp/bad.txt"
deny="$(mktemp)"
printf 'secret-nickname\n' >"$deny"
printf 'my pet is secret-nickname\n' >"$tmp/bad.txt"
assert_eq "a deny-list entry fails" "1" "$(DENY="$deny" scan)"
rm "$tmp/bad.txt"
assert_eq "clean again passes" "0" "$(DENY="$deny" scan)"

# --- ci-watch.sh and merge-pr.sh ----------------------------------------------
# shellcheck disable=SC1091
source scripts/ci-watch.sh
assert_eq "watcher: no status yet runs the gate" "yes" "$(needs_run "" 0)"
assert_eq "watcher: success is final" "no" "$(needs_run success 0)"
assert_eq "watcher: failure is final until a new push" "no" "$(needs_run failure 0)"
assert_eq "watcher: pending with a live run waits" "no" "$(needs_run pending 1)"
assert_eq "watcher: pending with no run is stale and reruns" "yes" "$(needs_run pending 0)"

fakebin="$(mktemp -d)"
calllog="$(mktemp)"
trap 'rm -rf "$tmp" "${deny:-}" "$fakebin" "$calllog"' EXIT
cat >"$fakebin/gh" <<'FAKE'
#!/usr/bin/env bash
echo "gh $*" >>"$FAKE_CALLS"
case "$1 $2" in
  "repo view") echo "owner/repo" ;;
  "pr view") printf '%s\t%s\t%s\n' "${FAKE_PR_STATE:-OPEN}" "${FAKE_SHA:-abc123}" "${FAKE_DRAFT:-false}" ;;
  "api repos/owner/repo/commits/abc123/status") echo "${FAKE_GATE_STATE:-}" ;;
  "pr merge") exit 0 ;;
  *) echo "unexpected: $*" >&2; exit 9 ;;
esac
FAKE
chmod +x "$fakebin/gh"
merge_run() { # env... -> exit code; merge call count in $calllog
  : >"$calllog"
  (PATH="$fakebin:$PATH" FAKE_CALLS="$calllog" env "$@" bash -c 'source scripts/merge-pr.sh; main 7' >/dev/null 2>&1; echo $?)
}
merged() { grep -c '^gh pr merge' "$calllog"; }
assert_eq "merge: green gate merges" "0" "$(merge_run FAKE_GATE_STATE=success)"
assert_eq "merge: green gate pins the head commit" "1" "$(grep -c 'match-head-commit abc123' "$calllog")"
assert_eq "merge: failed gate is refused" "1" "$(merge_run FAKE_GATE_STATE=failure)"
assert_eq "merge: refused means no merge call" "0" "$(merged)"
assert_eq "merge: no status yet is refused" "1" "$(merge_run FAKE_GATE_STATE=)"
assert_eq "merge: running gate is refused" "1" "$(merge_run FAKE_GATE_STATE=pending)"
assert_eq "merge: closed PR is refused" "1" "$(merge_run FAKE_GATE_STATE=success FAKE_PR_STATE=MERGED)"
assert_eq "merge: draft PR is refused" "1" "$(merge_run FAKE_GATE_STATE=success FAKE_DRAFT=true)"

# --- Node 26 pinning and verification ----------------------------------------
make_fake_node() { # dir version -> creates executable $dir/node printing $version
  mkdir -p "$1"
  cat >"$1/node" <<EOF
#!/usr/bin/env bash
printf '%s\n' '$2'
EOF
  chmod +x "$1/node"
}

node_tmp="$tmp/node"
make_fake_node "$node_tmp/n26/bin" "v26.13.1"
make_fake_node "$node_tmp/n26_14/bin" "v26.14.0"
make_fake_node "$node_tmp/n27/bin" "v27.0.0-alpha.0.1.0"
make_fake_node "$node_tmp/n260/bin" "v260.0.0"
mkdir -p "$node_tmp/empty"

assert_eq "require_node_26: v26.13.1 passes" "0" "$(PATH="$node_tmp/n26/bin:/usr/bin:/bin" require_node_26 >/dev/null 2>&1; echo $?)"
assert_eq "require_node_26: logs version on pass" "Using Node v26.13.1 ($node_tmp/n26/bin/node)" "$(PATH="$node_tmp/n26/bin:/usr/bin:/bin" require_node_26 2>/dev/null)"
assert_eq "require_node_26: v26.14.0 passes" "0" "$(PATH="$node_tmp/n26_14/bin:/usr/bin:/bin" require_node_26 >/dev/null 2>&1; echo $?)"
assert_eq "require_node_26: v27.0.0-alpha.0.1.0 fails" "1" "$(PATH="$node_tmp/n27/bin:/usr/bin:/bin" require_node_26 >/dev/null 2>&1; echo $?)"
assert_eq "require_node_26: writes failure to stderr" "1" "$(err="$(PATH="$node_tmp/n27/bin:/usr/bin:/bin" require_node_26 2>&1 >/dev/null)"; [ -n "$err" ] && echo 1 || echo 0)"
assert_eq "require_node_26: v260.0.0 fails" "1" "$(PATH="$node_tmp/n260/bin:/usr/bin:/bin" require_node_26 >/dev/null 2>&1; echo $?)"
assert_eq "require_node_26: missing node fails" "1" "$(PATH="$node_tmp/empty:/usr/bin:/bin" require_node_26 >/dev/null 2>&1; echo $?)"
assert_eq "check_web: fails fast under Node 27" "1" "$(PATH="$node_tmp/n27/bin:/usr/bin:/bin" check_web >/dev/null 2>&1; echo $?)"
assert_eq "check_scanner: fails fast under Node 27" "1" "$(PATH="$node_tmp/n27/bin:/usr/bin:/bin" check_scanner >/dev/null 2>&1; echo $?)"

fnm_pref="$node_tmp/fnm-pref"
make_fake_node "$fnm_pref/node-versions/v26.13.1/installation/bin" "v26.13.1"
make_fake_node "$fnm_pref/node-versions/v26.14.0/installation/bin" "v26.14.0"
make_fake_node "$fnm_pref/node-versions/v27.0.0-alpha.0.1.0/installation/bin" "v27.0.0-alpha.0.1.0"
brew_26="$node_tmp/brew/opt/node@26/bin"
make_fake_node "$brew_26" "v26.14.0"

assert_eq "pin_node_26_path: prefers fnm v26.13.1 over newer v26 and v27" \
  "$fnm_pref/node-versions/v26.13.1/installation/bin:/opt/homebrew/bin:/usr/bin" \
  "$(pin_node_26_path "/opt/homebrew/bin:/usr/bin" "$fnm_pref" "$brew_26")"

assert_eq "pin_node_26_path: respects FNM_DIR when fnm_dir arg omitted" \
  "$fnm_pref/node-versions/v26.13.1/installation/bin:/opt/homebrew/bin:/usr/bin" \
  "$(FNM_DIR="$fnm_pref" pin_node_26_path "/opt/homebrew/bin:/usr/bin")"

home_fnm="$node_tmp/home/.local/share/fnm"
make_fake_node "$home_fnm/node-versions/v26.13.1/installation/bin" "v26.13.1"
assert_eq "pin_node_26_path: defaults to HOME/.local/share/fnm when FNM_DIR is unset" \
  "$home_fnm/node-versions/v26.13.1/installation/bin:/opt/homebrew/bin:/usr/bin" \
  "$(env -u FNM_DIR HOME="$node_tmp/home" bash -c 'source scripts/ci-local.sh; pin_node_26_path "/opt/homebrew/bin:/usr/bin"')"

assert_eq "pin_node_26_path: promotes v26.13.1 ahead of /opt/homebrew/bin without duplicate" \
  "$fnm_pref/node-versions/v26.13.1/installation/bin:/opt/homebrew/bin:/usr/bin" \
  "$(pin_node_26_path "/opt/homebrew/bin:$fnm_pref/node-versions/v26.13.1/installation/bin:/usr/bin" "$fnm_pref" "$brew_26")"

fnm_newest="$node_tmp/fnm-newest"
make_fake_node "$fnm_newest/node-versions/v26.9.0/installation/bin" "v26.9.0"
make_fake_node "$fnm_newest/node-versions/v26.14.0/installation/bin" "v26.14.0"
make_fake_node "$fnm_newest/node-versions/v27.0.0-alpha.0.1.0/installation/bin" "v27.0.0-alpha.0.1.0"
assert_eq "pin_node_26_path: falls back to newest fnm v26.* via version sort" \
  "$fnm_newest/node-versions/v26.14.0/installation/bin:/opt/homebrew/bin:/usr/bin" \
  "$(pin_node_26_path "/opt/homebrew/bin:/usr/bin" "$fnm_newest" "$brew_26")"

fnm_v27_only="$node_tmp/fnm-v27"
make_fake_node "$fnm_v27_only/node-versions/v27.0.0-alpha.0.1.0/installation/bin" "v27.0.0-alpha.0.1.0"
assert_eq "pin_node_26_path: falls back to brew node@26 when fnm has no v26" \
  "$brew_26:/opt/homebrew/bin:/usr/bin" \
  "$(pin_node_26_path "/opt/homebrew/bin:/usr/bin" "$fnm_v27_only" "$brew_26")"

assert_eq "pin_node_26_path: leaves PATH unchanged when no Node 26 exists" \
  "/opt/homebrew/bin:/usr/bin" \
  "$(pin_node_26_path "/opt/homebrew/bin:/usr/bin" "$fnm_v27_only" "$node_tmp/missing-brew")"

# --- queue.sh: heavy runs take turns with the gate ---------------------------
qlock="$(mktemp -d)/lock"
qlog="$(mktemp)"
q() { CAREER_OS_CI_LOCK="$qlock" CAREER_OS_LOCK_POLL=1 scripts/queue.sh "$@"; }
q sh -c 'sleep 2; echo first >>"$0"' "$qlog" &
sleep 0.5
q sh -c 'echo second >>"$0"' "$qlog"
wait
assert_eq "queue: runs take turns in order" "first second" "$(tr '\n' ' ' <"$qlog" | sed 's/ $//')"
assert_eq "queue: lock is released afterwards" "no" "$([ -d "$qlock" ] && echo yes || echo no)"
assert_eq "queue: exit status of the command is kept" "3" "$(q sh -c 'exit 3'; echo $?)"
mkdir -p "$qlock" && echo 999999 >"$qlock/pid"
assert_eq "queue: a dead holder does not block" "ok" "$(q echo ok)"
assert_eq "queue: no command is a usage error" "2" "$(q >/dev/null 2>&1; echo $?)"

exit "$fail"
