#!/usr/bin/env bash
# Tests approved-diff.sh in a throwaway git repository and with made-up statuses.
# No network, no secrets.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/approved-diff.sh"
pass=0
fail=0
ok() { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
same() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 ('$2' vs '$3')"; fi; }
differ() { if [ "$2" != "$3" ]; then ok "$1"; else bad "$1 (both '$2')"; fi; }

repo="$(mktemp -d)"
trap 'rm -rf "$repo"' EXIT
g() { git -C "$repo" -c user.name=t -c user.email=t@example.com "$@"; }
g init -q -b main
printf 'a\nb\nc\nd\ne\nf\ng\nh\n' > "$repo/app.txt"
printf 'one\n' > "$repo/other.txt"
g add . && g commit -qm base
base="$(g rev-parse HEAD)"

# A PR that changes line b.
g checkout -qb pr
sed -i 's/^b$/B/' "$repo/app.txt"
g commit -qam pr
approved="$(g rev-parse HEAD)"

# main moves on in another file; the PR is rebased onto it unchanged.
g checkout -q main
printf 'two\n' >> "$repo/other.txt"
g commit -qam main2
main2="$(g rev-parse HEAD)"
g checkout -q pr
g rebase -q main
rebased="$(g rev-parse HEAD)"

# A push after approval that changes the PR.
printf 'x\n' >> "$repo/app.txt"
g commit -qam more
changed="$(g rev-parse HEAD)"

pid() { (cd "$repo" && bash "$script" patch-id "$1" "$2"); }
p_approved="$(pid "$base" "$approved")"
same   "a rebase onto a newer main keeps the patch-id" "$p_approved" "$(pid "$main2" "$rebased")"
differ "a new change after approval changes it"        "$p_approved" "$(pid "$main2" "$changed")"
same   "no change is 'empty'"                          "empty"       "$(pid "$base" "$base")"

# A stack: lower PR then upper PR on top of it. The upper's own change keeps its
# patch-id after the lower is squash-merged and the upper is rebased onto main.
g checkout -q main
g checkout -qb lower
sed -i 's/^d$/D/' "$repo/app.txt"
g commit -qam lower
lower="$(g rev-parse HEAD)"
g checkout -qb upper
sed -i 's/^g$/G/' "$repo/app.txt"
g commit -qam upper
upper="$(g rev-parse HEAD)"
p_upper="$(pid "$lower" "$upper")"
g checkout -q main
g merge -q --squash lower > /dev/null && g commit -qm "lower (#1)"
squashed="$(g rev-parse HEAD)"
g checkout -q upper
g rebase -q --onto main "$lower" upper
restacked="$(g rev-parse HEAD)"
same "a restacked upper PR keeps its own patch-id" "$p_upper" "$(pid "$squashed" "$restacked")"

same "record format" "pr=7 patch=abc" "$(bash "$script" record 7 abc)"

st() { printf '{"context":"%s","state":"%s","creator":{"login":"%s"},"description":"%s"}' "$1" "$2" "$3" "$4"; }
ctx="$(bash "$script" context)"
m() { if printf '%s' "$4" | bash "$script" match "$1" "$2" "$3"; then echo yes; else echo no; fi; }
same "a recorded approval matches"          yes "$(m 7 abc github-actions\[bot\] "[$(st "$ctx" success 'github-actions[bot]' 'pr=7 patch=abc')]")"
same "another patch-id does not match"      no  "$(m 7 abd github-actions\[bot\] "[$(st "$ctx" success 'github-actions[bot]' 'pr=7 patch=abc')]")"
same "another PR does not match"            no  "$(m 8 abc github-actions\[bot\] "[$(st "$ctx" success 'github-actions[bot]' 'pr=7 patch=abc')]")"
same "a status from anyone else is ignored" no  "$(m 7 abc github-actions\[bot\] "[$(st "$ctx" success 'someone' 'pr=7 patch=abc')]")"
same "another context is ignored"           no  "$(m 7 abc github-actions\[bot\] "[$(st other success 'github-actions[bot]' 'pr=7 patch=abc')]")"
same "an empty change never matches"        no  "$(m 7 empty github-actions\[bot\] "[$(st "$ctx" success 'github-actions[bot]' 'pr=7 patch=empty')]")"
same "no statuses do not match"             no  "$(m 7 abc github-actions\[bot\] '[]')"

echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
