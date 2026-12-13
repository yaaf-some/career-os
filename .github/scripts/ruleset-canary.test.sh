#!/usr/bin/env bash
# Tests ruleset-canary.sh against a stub `gh` that logs every call. No network. Proves the
# canary opens two PRs, never arms auto-merge, and always closes its PRs and deletes its
# branches, whether the verdict is right or wrong.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
pass=0
fail=0

ok() { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
has() { if grep -qE "$2" "$work/log"; then ok "$1"; else bad "$1"; fi; }
hasnot() { if grep -qE "$2" "$work/log"; then bad "$1"; else ok "$1"; fi; }

mkdir "$work/bin"
cat > "$work/bin/gh" <<'STUB'
#!/usr/bin/env bash
echo "$*" >> "$STUB_LOG"
args="$*"
case "$args" in
  *"git/ref/heads/main"*) echo 0123456789abcdef ;;
  *"-X POST"*"/pulls"*) ;;
  *"api repos/o/r/pulls -f title="*)
    n=$(( $(cat "$STUB_DIR/n" 2>/dev/null || echo 100) + 1 )); echo "$n" > "$STUB_DIR/n"; echo "$n" ;;
  *"pulls?state=open"*) [ -f "$STUB_DIR/n" ] && printf "101\n102\n" ;;
  *"matching-refs"*) [ -f "$STUB_DIR/n" ] && printf "refs/heads/chore/ruleset-canary-protected-7\nrefs/heads/chore/ruleset-canary-open-7\n" ;;
  *"check-runs"*) echo success ;;
  *"pulls/101 "*"mergeable_state"*) echo "$STUB_PROTECTED_STATE" ;;
  *"pulls/102 "*"mergeable_state"*) echo clean ;;
  *"--jq .user.login"*) echo "${STUB_AUTHOR:-career-os-agent-ys[bot]}" ;;
  *"pulls/"*"--jq .head.sha"*) echo feedface ;;
esac
exit 0
STUB
chmod +x "$work/bin/gh"

run() {
  : > "$work/log"
  rm -f "$work/n"
  PATH="$work/bin:$PATH" STUB_LOG="$work/log" STUB_DIR="$work" STUB_PROTECTED_STATE="$1" STUB_AUTHOR="${2:-}" \
    GH_TOKEN=x REPO=o/r RUN_ID=7 CANARY_TRIES=1 bash "$here/ruleset-canary.sh" > "$work/out" 2>&1
}

run blocked; rc=$?
if [ "$rc" -eq 0 ]; then ok "right verdicts: exit 0"; else bad "right verdicts: exit $rc"; fi
has "protected canary branch is created" 'git/refs.*chore/ruleset-canary-protected-7'
has "open canary branch is created" 'git/refs.*chore/ruleset-canary-open-7'
has "the protected canary touches a CODEOWNERS path" 'contents/\.github/canary/'
has "the other canary touches no CODEOWNERS path" 'contents/\.agents/runs/'
hasnot "auto-merge is never armed" 'auto_merge|graphql|/merge'
has "both canary PRs are closed" 'PATCH repos/o/r/pulls/101 -f state=closed'
has "the second canary PR is closed" 'PATCH repos/o/r/pulls/102 -f state=closed'
has "both canary branches are deleted" 'DELETE repos/o/r/git/refs/heads/chore/ruleset-canary-open-7'

run clean; rc=$?
if [ "$rc" -eq 1 ]; then ok "protected PR not blocked: exit 1"; else bad "protected PR not blocked: exit $rc"; fi
if grep -q "code owner review is not being enforced" "$work/out"; then ok "says why it failed"; else bad "says why it failed"; fi
has "cleanup also runs after a failure" 'PATCH repos/o/r/pulls/101 -f state=closed'

run blocked yaaf-some; rc=$?
if [ "$rc" -eq 3 ]; then ok "a code owner author is inconclusive: exit 3"; else bad "a code owner author is inconclusive: exit $rc"; fi
hasnot "an inconclusive run opens no merge" '/merge'

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
