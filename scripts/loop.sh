#!/usr/bin/env bash
# Works through the roadmap unattended on the owner's Mac, one task per fresh agent session
# (docs/studio/OPERATING-MODEL.md, docs/studio/mac-work.md). The owner starts it; nothing else does.
#
#   scripts/loop.sh                          Claude, pool "mac", up to 5 tasks or 8 hours
#   scripts/loop.sh --pool mac,cloud --max 8   the whole roadmap from the Mac (after Duet)
#   scripts/loop.sh --agent codex --pool codex   Codex builds, a short Claude session publishes
#   scripts/loop.sh --coordinate-only        one coordinator pass, no tasks
#
# Before each task it runs one pass of the coordinate skill on a cheap model (owner's answers on
# the Studio status issue become roadmap PRs; stuck PRs move on). --no-coordinate skips it.
# Stops cleanly when nothing is ready, a usage limit is hit, two tasks in a row fail, or the time
# or task budget runs out. Logs go to ~/.career-os-loop/, outside the repo.
set -euo pipefail

agent=claude
pool=mac
max=5
hours=8
coordinate=1
while [ $# -gt 0 ]; do
  case "$1" in
    --agent) agent="$2"; shift 2 ;;
    --pool) pool="$2"; shift 2 ;;
    --max) max="$2"; shift 2 ;;
    --hours) hours="$2"; shift 2 ;;
    --no-coordinate) coordinate=0; shift ;;
    --coordinate-only) coordinate=1; max=0; shift ;;
    -h | --help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "loop: unknown option $1" >&2; exit 2 ;;
  esac
done
case "$agent" in claude | codex) ;; *) echo "loop: --agent is claude or codex" >&2; exit 2 ;; esac

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
repo="${LOOP_REPO:-yaaf-some/career-os}"
logs="$HOME/.career-os-loop"
mkdir -p "$logs"
deadline=$(($(date +%s) + hours * 3600))
claude_args=(--model "${LOOP_CLAUDE_MODEL:-sonnet}" --permission-mode "${LOOP_PERMISSION_MODE:-auto}")
limit_re='usage limit|rate limit|limit reached|quota exceeded|out of credits|try again later'

say() { echo "loop $(date '+%H:%M'): $*"; }

hit_limit() { grep -Eiq "$limit_re" "$1"; }

# One coordinator pass (.agents/skills/coordinate). Always Claude: Codex runs without network
# here (.codex/config.toml), so it can't read GitHub. Returns 1 if a usage limit was hit.
coordinate_pass() {
  local log
  log="$logs/$(date '+%Y%m%d-%H%M')-coordinate.log"
  say "coordinator pass (log: $log)"
  git fetch -q origin main
  git switch -q --detach origin/main
  set +e
  claude -p "The owner started this loop himself. Run one pass of the coordinate skill, then stop. Never merge." \
    --model "${LOOP_COORD_MODEL:-haiku}" --permission-mode "${LOOP_PERMISSION_MODE:-auto}" > "$log" 2>&1
  set -e
  if hit_limit "$log"; then say "Claude reached a usage limit in the coordinator pass"; return 1; fi
  return 0
}

if [ -n "$(git status --porcelain)" ]; then
  say "the checkout has uncommitted changes; commit or move them first"
  exit 1
fi

done_count=0
failures=0
if [ "$max" -eq 0 ]; then
  coordinate_pass || true
  exit 0
fi
while [ "$done_count" -lt "$max" ] && [ "$(date +%s)" -lt "$deadline" ]; do
  if [ "$coordinate" -eq 1 ] && ! coordinate_pass && [ "$agent" = claude ]; then break; fi
  git fetch -q origin main
  git switch -q --detach origin/main
  prs="$(mktemp)"
  gh api "repos/$repo/pulls?state=all&per_page=100" > "$prs"
  set +e
  task="$(node scripts/roadmap.mjs next --pool "$pool" < "$prs")"
  status=$?
  set -e
  rm -f "$prs"
  if [ "$status" -eq 3 ]; then say "nothing ready for pool $pool; stopping"; break; fi
  [ "$status" -eq 0 ] || { say "roadmap check failed"; exit 1; }

  id="$(printf '%s' "$task" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).id))')"
  log="$logs/$(date '+%Y%m%d-%H%M')-$id.log"
  say "starting $id with $agent (log: $log)"
  prompt="The owner started this loop himself. Use the next-task skill to carry this one roadmap task to a ready PR, then stop. Never merge. If the next step is the owner's, stop and say so. Task: $task"

  set +e
  if [ "$agent" = claude ]; then
    STUDIO_STOP_CHECK=1 claude -p "$prompt" "${claude_args[@]}" > "$log" 2>&1
    rc=$?
  else
    codex exec --sandbox workspace-write "$prompt Build and commit on a branch named for the task; do not push." > "$log" 2>&1
    rc=$?
    if [ "$rc" -eq 0 ] && ! hit_limit "$log"; then
      STUDIO_STOP_CHECK=1 claude -p "Codex built roadmap task $id on the current branch. Run steps 4 to 7 of the next-task skill for it (prove, draft PR through Agent PR, fresh review, ready). Never merge." "${claude_args[@]}" >> "$log" 2>&1
      rc=$?
    fi
  fi
  set -e

  if hit_limit "$log"; then
    say "$agent reached a usage limit during $id; the branch has its pushed work. Run again later to resume."
    break
  fi
  if [ "$rc" -ne 0 ]; then
    failures=$((failures + 1))
    say "$id ended with exit $rc (see log)"
    if [ "$failures" -ge 2 ]; then say "two tasks in a row failed; stopping"; break; fi
  else
    failures=0
    done_count=$((done_count + 1))
    say "$id finished"
  fi
  git switch -q --detach origin/main 2> /dev/null || true
done

say "done: $done_count task(s) this run"
