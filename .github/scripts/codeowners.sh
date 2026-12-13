#!/usr/bin/env bash
# Reads .github/CODEOWNERS, the single list of paths that need the owner's review (ADR-041).
#
#   codeowners.sh match [section] [codeowners-file]   paths on stdin -> those that match
#
# A "#! name" comment line starts a section; entries before the first one are in "protected".
# With no section, every section matches. The agent hook uses the "rails" section to ask
# before an edit; everything else only gets a note, because GitHub enforces the review.
#
# Pattern rules (the subset this repository uses): a leading / anchors at the root, a
# trailing / matches everything under that directory, otherwise the glob must match the
# whole path; * also crosses /.
set -euo pipefail

cmd="${1:-}"
[ "$cmd" = match ] || { echo "usage: $0 match [section] [codeowners-file]" >&2; exit 2; }
want="${2:-}"
file="${3:-.github/CODEOWNERS}"
[ -f "$file" ] || { echo "no $file" >&2; exit 2; }

section=protected
patterns=()
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    '#!'*) section="$(printf '%s' "${line#\#!}" | tr -d '[:space:]')"; continue ;;
    '#'* | '') continue ;;
  esac
  pat="${line%%[[:space:]]*}"
  if [ -z "$want" ] || [ "$want" = "$section" ]; then
    patterns+=("$pat")
  fi
done < "$file"

while IFS= read -r path || [ -n "$path" ]; do
  [ -n "$path" ] || continue
  for pat in "${patterns[@]+"${patterns[@]}"}"; do
    p="${pat#/}"
    case "$pat" in
      */) if [[ "$path" == "$p"* ]]; then echo "$path"; break; fi ;;
      *) # shellcheck disable=SC2053  # the pattern is meant to be a glob
         if [[ "$path" == $p ]]; then echo "$path"; break; fi ;;
    esac
  done
done
