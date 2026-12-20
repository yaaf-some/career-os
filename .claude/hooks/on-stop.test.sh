#!/usr/bin/env bash
# Tests on-stop.sh in a throwaway repo whose scripts/check.sh passes or fails on demand.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
hook="$here/on-stop.sh"
pass=0
fail=0

work="$(mktemp -d)"
export TMPDIR="$work/tmp"
mkdir -p "$TMPDIR" "$work/repo/scripts"
trap 'rm -rf "$work"' EXIT
cd "$work/repo" || exit 1
git init -q -b main .
git -c user.email=t@example.com -c user.name=t commit -q --allow-empty -m base
printf '#!/usr/bin/env bash\n[ -f ok ] || { echo "check failed" >&2; exit 1; }\n' > scripts/check.sh

# expect <name> <exit code> [env assignments...]  (payload has a fixed session id)
expect() {
  local name="$1" want="$2" got
  shift 2
  echo '{"session_id":"t-1"}' | env CLAUDE_PROJECT_DIR="$work/repo" "$@" bash "$hook" > /dev/null 2>&1
  got=$?
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1)); echo "ok   $name"
  else
    fail=$((fail + 1)); echo "FAIL $name (wanted exit $want, got $got)"
  fi
}

expect "local sessions are never held"  0 CLAUDE_CODE_REMOTE=false
expect "a failing check blocks (1)"     2 CLAUDE_CODE_REMOTE=true
expect "a failing check blocks (2)"     2 CLAUDE_CODE_REMOTE=true
expect "a failing check blocks (3)"     2 CLAUDE_CODE_REMOTE=true
expect "fourth try lets it stop"        0 CLAUDE_CODE_REMOTE=true
expect "counter starts again"           2 CLAUDE_CODE_REMOTE=true
touch ok
expect "a passing check lets it stop"   0 CLAUDE_CODE_REMOTE=true
rm ok
expect "the loop runner turns it on"    2 STUDIO_STOP_CHECK=1
rm -f "$TMPDIR"/studio-check-tries-*

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
