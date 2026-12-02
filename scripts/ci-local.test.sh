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
watchdir="$(mktemp -d)"
statusdir="$(mktemp -d)"
watch_holder=""
# shellcheck disable=SC2329 # run by EXIT trap
cleanup_test() {
  [ -n "$watch_holder" ] && kill "$watch_holder" 2>/dev/null || true
  rm -rf "$tmp" "${deny:-}" "$fakebin" "$calllog" "$watchdir" "$statusdir"
}
trap cleanup_test EXIT
mkdir -p "$watchdir/scripts"
cp scripts/ci-watch.sh scripts/merge-pr.sh "$watchdir/scripts/"
cat >"$watchdir/scripts/ci-local.sh" <<'FAKE'
#!/usr/bin/env bash
echo "ci-local $*" >>"$FAKE_CALLS"
if [ -n "${FAKE_CI_LOCAL_POST:-}" ] && [ "${1:-}" = "--pr" ] && [ -n "${2:-}" ]; then
  sha="$(gh pr view "$2" --json headRefOid --jq .headRefOid 2>/dev/null || true)"
  [ -n "$sha" ] && [ -n "${FAKE_STATUS_DIR:-}" ] && printf '%s' "$FAKE_CI_LOCAL_POST" >"$FAKE_STATUS_DIR/$sha"
fi
exit "${FAKE_GATE_EXIT:-0}"
FAKE
chmod +x "$watchdir/scripts/ci-local.sh"

cat >"$fakebin/gh" <<'FAKE'
#!/usr/bin/env bash
echo "gh $*" >>"$FAKE_CALLS"
jq_expr=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "--jq" ]; then jq_expr="$arg"; prev=""; continue; fi
  [ "$arg" = "--jq" ] && prev="--jq"
done
apply_jq() {
  if [ -n "$jq_expr" ]; then jq -r "$jq_expr"; else cat; fi
}
case "$1 $2" in
  "repo view") echo "owner/repo" ;;
  "pr list")
    printf '%s\n' "${FAKE_PR_LIST_JSON:-[]}" | apply_jq
    ;;
  "pr view")
    pr="$3"
    if [ -n "${FAKE_PR_LIST_JSON:-}" ]; then
      printf '%s\n' "$FAKE_PR_LIST_JSON" | jq -c --argjson n "$pr" 'map(select(.number == $n)) | first | ({state: (.state // "OPEN")} + .)' | apply_jq
    else
      jq -nc \
        --arg state "${FAKE_PR_STATE:-OPEN}" \
        --arg sha "${FAKE_SHA:-abc123}" \
        --argjson draft "${FAKE_DRAFT:-false}" \
        --argjson fork "${FAKE_FORK:-false}" \
        --arg author "${FAKE_AUTHOR-owner}" \
        --arg author_null "${FAKE_AUTHOR_NULL:-0}" \
        --arg labels "${FAKE_LABELS:-}" \
        '{
          state: $state,
          headRefOid: $sha,
          isDraft: $draft,
          isCrossRepository: $fork,
          author: (if $author_null == "1" then null else {login: $author} end),
          labels: ($labels | split(",") | map(select(length > 0) | {name: .}))
        }' | apply_jq
    fi
    ;;
  "api repos/owner/repo/commits/"*"/status")
    rest="${2#repos/owner/repo/commits/}"
    sha="${rest%/status}"
    st="${FAKE_GATE_STATE:-}"
    if [ -n "${FAKE_STATUS_DIR:-}" ] && [ -f "$FAKE_STATUS_DIR/$sha" ]; then
      st="$(cat "$FAKE_STATUS_DIR/$sha")"
    fi
    if [ -n "$st" ]; then
      jq -nc --arg s "$st" '{statuses:[{context:"local-ci/gate",state:$s}]}' | apply_jq
    else
      printf '{"statuses":[]}\n' | apply_jq
    fi
    ;;
  "pr merge")
    pr="$3"
    case " ${FAKE_MERGE_FAIL_PRS:-} " in
      *" $pr "*) exit 1 ;;
    esac
    [ "${FAKE_MERGE_FAIL:-0}" = 1 ] && exit 1
    exit 0
    ;;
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

# --- automerge (--automerge and ci-watch.sh) ----------------------------------
automerge_run() { # env... -> exit code for main --automerge 7
  : >"$calllog"
  (PATH="$fakebin:$PATH" FAKE_CALLS="$calllog" env "$@" bash -c 'source scripts/merge-pr.sh; main --automerge 7' >/dev/null 2>&1; echo $?)
}
assert_eq "automerge: green owner PR with label merges" "0" "$(automerge_run FAKE_GATE_STATE=success FAKE_LABELS=automerge)"
assert_eq "automerge: pins the head commit" "1" "$(grep -c 'match-head-commit abc123' "$calllog")"
assert_eq "automerge: matches label among multiple labels" "0" "$(automerge_run FAKE_GATE_STATE=success FAKE_LABELS=bug,automerge,docs)"
assert_eq "automerge: flag after PR number also works" "0" "$(: >"$calllog"; PATH="$fakebin:$PATH" FAKE_CALLS="$calllog" FAKE_GATE_STATE=success FAKE_LABELS=automerge bash -c 'source scripts/merge-pr.sh; main 7 --automerge' >/dev/null 2>&1; echo $?)"
assert_eq "automerge: rejects missing label" "1" "$(automerge_run FAKE_GATE_STATE=success FAKE_LABELS=)"
assert_eq "automerge: missing label means no merge call" "0" "$(merged)"
assert_eq "automerge: rejects non-automerge label" "1" "$(automerge_run FAKE_GATE_STATE=success FAKE_LABELS=automerge-later)"
assert_eq "automerge: rejects fork" "1" "$(automerge_run FAKE_GATE_STATE=success FAKE_LABELS=automerge FAKE_FORK=true)"
assert_eq "automerge: rejects non-owner" "1" "$(automerge_run FAKE_GATE_STATE=success FAKE_LABELS=automerge FAKE_AUTHOR=dependabot)"
assert_eq "automerge: rejects null author" "1" "$(automerge_run FAKE_GATE_STATE=success FAKE_LABELS=automerge FAKE_AUTHOR_NULL=1)"
assert_eq "automerge: rejects draft" "1" "$(automerge_run FAKE_GATE_STATE=success FAKE_LABELS=automerge FAKE_DRAFT=true)"
assert_eq "automerge: rejects failed gate" "1" "$(automerge_run FAKE_GATE_STATE=failure FAKE_LABELS=automerge)"
assert_eq "automerge: rejects missing gate status" "1" "$(automerge_run FAKE_GATE_STATE= FAKE_LABELS=automerge)"
assert_eq "automerge: rejects pending gate" "1" "$(automerge_run FAKE_GATE_STATE=pending FAKE_LABELS=automerge)"
assert_eq "automerge: rejects closed PR" "1" "$(automerge_run FAKE_GATE_STATE=success FAKE_LABELS=automerge FAKE_PR_STATE=CLOSED)"

gated() { grep -c '^ci-local' "$calllog"; }
watch_run() { # env... -> exit code
  : >"$calllog"
  (PATH="$fakebin:$PATH" FAKE_CALLS="$calllog" FAKE_STATUS_DIR="$statusdir" CAREER_OS_CI_LOCK="$watchdir/lock" env "$@" bash "$watchdir/scripts/ci-watch.sh" >/dev/null 2>&1; echo $?)
}
reset_statuses() { rm -f "$statusdir"/*; }

reset_statuses
printf 'success' >"$statusdir/sha10"
printf 'success' >"$statusdir/sha11"
pr_list='[
  {"number":10,"headRefOid":"sha10","isCrossRepository":false,"isDraft":false,"author":{"login":"owner"},"labels":[{"name":"automerge"}]},
  {"number":11,"headRefOid":"sha11","isCrossRepository":false,"isDraft":false,"author":{"login":"owner"},"labels":[{"name":"automerge"}]}
]'
assert_eq "watch: green automerge PR exits 0" "0" "$(watch_run FAKE_PR_LIST_JSON="$pr_list")"
assert_eq "watch: green automerge PR merges one PR" "1" "$(merged)"
assert_eq "watch: merged PR 10 with pinned head" "1" "$(grep -c '^gh pr merge 10 --squash --match-head-commit sha10$' "$calllog")"
assert_eq "watch: green automerge PR skips running gate" "0" "$(gated)"

reset_statuses
printf 'success' >"$statusdir/sha12"
pr_list='[
  {"number":12,"headRefOid":"sha12","isCrossRepository":false,"isDraft":false,"author":{"login":"owner"},"labels":[{"name":"docs"}]}
]'
assert_eq "watch: green PR without automerge exits 0" "0" "$(watch_run FAKE_PR_LIST_JSON="$pr_list")"
assert_eq "watch: green PR without automerge does not merge" "0" "$(merged)"
assert_eq "watch: green PR without automerge does not rerun gate" "0" "$(gated)"

reset_statuses
printf 'success' >"$statusdir/sha10"
pr_list='[
  {"number":10,"headRefOid":"sha10","isCrossRepository":false,"isDraft":false,"author":{"login":"owner"},"labels":[{"name":"automerge"}]},
  {"number":11,"headRefOid":"sha11","isCrossRepository":false,"isDraft":false,"author":{"login":"owner"},"labels":[]}
]'
assert_eq "watch: failed merge still continues to next PR" "0" "$(watch_run FAKE_PR_LIST_JSON="$pr_list" FAKE_MERGE_FAIL_PRS=10)"
assert_eq "watch: attempted merge on PR 10" "1" "$(grep -c '^gh pr merge 10 ' "$calllog")"
assert_eq "watch: gated PR 11 after PR 10 merge failed" "1" "$(grep -c '^ci-local --pr 11$' "$calllog")"

reset_statuses
printf 'success' >"$statusdir/sha21"
printf 'success' >"$statusdir/sha22"
pr_list='[
  {"number":21,"headRefOid":"sha21","isCrossRepository":true,"isDraft":false,"author":{"login":"owner"},"labels":[{"name":"automerge"}]},
  {"number":22,"headRefOid":"sha22","isCrossRepository":false,"isDraft":false,"author":{"login":"dependabot"},"labels":[{"name":"automerge"}]},
  {"number":23,"headRefOid":"sha23","isCrossRepository":false,"isDraft":true,"author":{"login":"owner"},"labels":[{"name":"automerge"}]},
  {"number":24,"headRefOid":"sha24","isCrossRepository":false,"isDraft":false,"author":null,"labels":[{"name":"automerge"}]}
]'
assert_eq "watch: skipped PRs exit 0" "0" "$(watch_run FAKE_PR_LIST_JSON="$pr_list")"
assert_eq "watch: fork, non-owner, draft, null-author never merge" "0" "$(merged)"
assert_eq "watch: fork, non-owner, draft, null-author never gate" "0" "$(gated)"

reset_statuses
printf 'success' >"$statusdir/sha10"
mkdir -p "$watchdir/lock"
sleep 30 &
watch_holder=$!
echo "$watch_holder" >"$watchdir/lock/pid"
pr_list='[
  {"number":10,"headRefOid":"sha10","isCrossRepository":false,"isDraft":false,"author":{"login":"owner"},"labels":[{"name":"automerge"}]},
  {"number":11,"headRefOid":"sha11","isCrossRepository":false,"isDraft":false,"author":{"login":"owner"},"labels":[]}
]'
assert_eq "watch: active gate lock exits 0" "0" "$(watch_run FAKE_PR_LIST_JSON="$pr_list")"
assert_eq "watch: active gate lock skips merge" "0" "$(merged)"
assert_eq "watch: active gate lock skips gate" "0" "$(gated)"
kill "$watch_holder" 2>/dev/null || true
wait "$watch_holder" 2>/dev/null || true
watch_holder=""
rm -rf "$watchdir/lock"

reset_statuses
pr_list='[
  {"number":10,"headRefOid":"sha10","isCrossRepository":false,"isDraft":false,"author":{"login":"owner"},"labels":[{"name":"automerge"}]}
]'
assert_eq "watch: newly gated automerge PR exits 0" "0" "$(watch_run FAKE_PR_LIST_JSON="$pr_list" FAKE_CI_LOCAL_POST=success FAKE_GATE_EXIT=0)"
assert_eq "watch: newly gated automerge PR ran gate" "1" "$(grep -c '^ci-local --pr 10$' "$calllog")"
assert_eq "watch: newly gated automerge PR immediately merges" "1" "$(grep -c '^gh pr merge 10 --squash --match-head-commit sha10$' "$calllog")"

reset_statuses
assert_eq "watch: failed gate on automerge PR exits 0" "0" "$(watch_run FAKE_PR_LIST_JSON="$pr_list" FAKE_CI_LOCAL_POST=failure FAKE_GATE_EXIT=1)"
assert_eq "watch: failed gate on automerge PR ran gate" "1" "$(gated)"
assert_eq "watch: failed gate on automerge PR does not merge" "0" "$(merged)"

reset_statuses
pr_list='[
  {"number":11,"headRefOid":"sha11","isCrossRepository":false,"isDraft":false,"author":{"login":"owner"},"labels":[]}
]'
assert_eq "watch: newly gated non-automerge PR exits 0" "0" "$(watch_run FAKE_PR_LIST_JSON="$pr_list" FAKE_CI_LOCAL_POST=success FAKE_GATE_EXIT=0)"
assert_eq "watch: newly gated non-automerge PR ran gate" "1" "$(gated)"
assert_eq "watch: newly gated non-automerge PR does not merge" "0" "$(merged)"

reset_statuses
pr_list='[
  {"number":10,"headRefOid":"sha10","isCrossRepository":false,"isDraft":false,"author":{"login":"owner"},"labels":[{"name":"automerge"}]},
  {"number":11,"headRefOid":"sha11","isCrossRepository":false,"isDraft":false,"author":{"login":"owner"},"labels":[]}
]'
assert_eq "watch: post-gate merge failure still stops after one gated PR" "0" "$(watch_run FAKE_PR_LIST_JSON="$pr_list" FAKE_CI_LOCAL_POST=success FAKE_GATE_EXIT=0 FAKE_MERGE_FAIL_PRS=10)"
assert_eq "watch: only PR 10 ran gate" "1" "$(gated)"
assert_eq "watch: attempted merge on PR 10" "1" "$(grep -c '^gh pr merge 10 ' "$calllog")"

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
