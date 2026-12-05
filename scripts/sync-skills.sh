#!/usr/bin/env bash
# .agents/skills is canonical. .claude/skills holds symlinks to it — never edit a copy.
#   scripts/sync-skills.sh          (re)create the symlinks
#   scripts/sync-skills.sh --check  fail if a link is missing, wrong, or a real file crept in
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
src="$root/.agents/skills"
dst="$root/.claude/skills"

if [[ "${1:-}" == "--check" ]]; then
  fail=0
  for d in "$src"/*/; do
    name="$(basename "$d")"
    link="$dst/$name/SKILL.md"
    want="../../../.agents/skills/$name/SKILL.md"
    if [[ ! -L "$link" ]]; then
      echo "not a symlink: .claude/skills/$name/SKILL.md" >&2; fail=1
    elif [[ "$(readlink "$link")" != "$want" ]]; then
      echo "wrong target: .claude/skills/$name/SKILL.md -> $(readlink "$link")" >&2; fail=1
    elif ! diff -q "$d/SKILL.md" "$link" >/dev/null; then
      echo "content drift: $name" >&2; fail=1
    fi
  done
  for d in "$dst"/*/; do
    name="$(basename "$d")"
    [[ -d "$src/$name" ]] || { echo "orphan: .claude/skills/$name" >&2; fail=1; }
  done
  (( fail == 0 )) && echo "skills in sync ($(ls -1 "$src" | wc -l | tr -d ' ') skills, symlinked)"
  exit $fail
fi

mkdir -p "$dst"
for d in "$src"/*/; do
  name="$(basename "$d")"
  mkdir -p "$dst/$name"
  ln -sfn "../../../.agents/skills/$name/SKILL.md" "$dst/$name/SKILL.md"
done
for d in "$dst"/*/; do
  name="$(basename "$d")"
  [[ -d "$src/$name" ]] && continue
  rm -rf "$dst/$name"
done
echo "linked $(ls -1 "$src" | wc -l | tr -d ' ') skills -> .claude/skills"
