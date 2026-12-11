#!/usr/bin/env bash
# Tests approved-diff.sh in a throwaway git repository and with made-up reviews.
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

# carries: the change at head is the change approved, from git objects alone.
c() { if (cd "$repo" && bash "$script" carries "$@" > /dev/null); then echo yes; else echo no; fi; }
same "a rebase onto a newer main carries the approval"   yes "$(c "$main2" "$approved" "$rebased")"
same "a change after approval does not"                  no  "$(c "$main2" "$approved" "$changed")"
same "a restacked upper PR carries, measured from lower" yes "$(c "$squashed" "$upper" "$restacked" "$lower")"
same "without the merged lower PR it does not"           no  "$(c "$squashed" "$upper" "$restacked")"
same "an unrelated merged head does not help"            no  "$(c "$squashed" "$upper" "$restacked" "$approved")"

# Not stacked (#354, 2026-12-11): the upper PR targets main but sits on the lower PR's
# branch. The lower PR is squash-merged and main is merged into the upper branch.
g checkout -q main
g checkout -qb lower2
sed -i 's/^h$/H/' "$repo/app.txt"
g commit -qam lower2
lower2="$(g rev-parse HEAD)"
g checkout -qb upper2
printf 'three\n' >> "$repo/other.txt"
g commit -qam upper2
upper2="$(g rev-parse HEAD)"
g checkout -q main
g merge -q --squash lower2 > /dev/null && g commit -qm "lower2 (#2)"
main3="$(g rev-parse HEAD)"
g checkout -q upper2
g merge -q --no-edit main > /dev/null
updated="$(g rev-parse HEAD)"
same "main merged into a PR built on a merged PR carries" yes "$(c "$main3" "$upper2" "$updated" "$lower2")"
# The same update, with something more slipped into the merge commit.
g checkout -q -b sneaky "$upper2"
g merge -q --no-commit main > /dev/null 2>&1 || true
printf 'extra\n' >> "$repo/app.txt"
g add . && g commit -qm "merge main"
sneaky="$(g rev-parse HEAD)"
same "a merge that adds more does not carry"              no  "$(c "$main3" "$upper2" "$sneaky" "$lower2")"
# The lower PR's branch moved on after the upper PR was approved (#355, 2026-12-11):
# main was merged into the lower branch, then it was squash-merged, then main was
# merged into the upper branch.
g checkout -q main
g checkout -qb lower3
printf 'four\n' > "$repo/third.txt"
g add . && g commit -qm lower3
g checkout -qb upper3
printf 'five\n' >> "$repo/third.txt"
g commit -qam upper3
upper3="$(g rev-parse HEAD)"
g checkout -q main
printf 'six\n' > "$repo/fourth.txt"
g add . && g commit -qm "main moves"
g checkout -q lower3
g merge -q --no-edit main > /dev/null
lower3="$(g rev-parse HEAD)"
g checkout -q main
g merge -q --squash lower3 > /dev/null && g commit -qm "lower3 (#3)"
main4="$(g rev-parse HEAD)"
g checkout -q upper3
g merge -q --no-edit "$lower3" > /dev/null
g merge -q --no-edit -X ours main > /dev/null
updated3="$(g rev-parse HEAD)"
same "a PR built on an older commit of a merged PR carries" yes "$(c "$main4" "$upper3" "$updated3" "$lower3")"
printf 'extra\n' >> "$repo/third.txt"
g commit -qam "more"
same "and with more added it does not"                     no  "$(c "$main4" "$upper3" "$(g rev-parse HEAD)" "$lower3")"
same "an unrelated merged PR does not help it"             no  "$(c "$main4" "$upper3" "$updated3" "$lower2")"
same "an empty change never carries"                      no  "$(c "$main3" "$main3" "$main3")"

# approval: the owner's approval that still stands.
rv() { printf '{"id":%s,"user":{"login":"%s"},"state":"%s","commit_id":"%s"}' "$1" "$2" "$3" "$4"; }
dm() { printf '{"event":"review_dismissed","actor":{"login":"%s"},"dismissed_review":{"review_id":%s,"state":"%s"}}' "$1" "$2" "$3"; }
events="$(mktemp)"
a() { printf '%s' "$2" > "$events"; printf '%s' "$1" | bash "$script" approval owner "$events" 2> /dev/null || echo none; }
same "an approval stands"                         aaa  "$(a "[$(rv 1 owner APPROVED aaa)]" '[]')"
same "the latest decisive review wins"            none "$(a "[$(rv 1 owner APPROVED aaa),$(rv 2 owner CHANGES_REQUESTED bbb)]" '[]')"
same "comments do not count"                      aaa  "$(a "[$(rv 1 owner APPROVED aaa),$(rv 2 owner COMMENTED bbb)]" '[]')"
same "someone else's approval does not count"     none "$(a "[$(rv 1 agent APPROVED aaa)]" '[]')"
same "an approval GitHub dismissed on a push stands" aaa "$(a "[$(rv 1 owner DISMISSED aaa)]" "[$(dm 'app[bot]' 1 approved)]")"
same "events in pages are read"                   aaa  "$(a "[$(rv 1 owner DISMISSED aaa)]" "[] [$(dm 'app[bot]' 1 approved)]")"
same "an approval the owner dismissed does not"   none "$(a "[$(rv 1 owner DISMISSED aaa)]" "[$(dm owner 1 approved)]")"
same "a dismissed change request is no approval"  none "$(a "[$(rv 1 owner DISMISSED aaa)]" "[$(dm 'app[bot]' 1 changes_requested)]")"
same "a dismissal with no event does not count"   none "$(a "[$(rv 1 owner DISMISSED aaa)]" "[$(dm 'app[bot]' 9 approved)]")"
same "no reviews, no approval"                    none "$(a '[]' '[]')"
rm -f "$events"

echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
