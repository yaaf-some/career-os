#!/usr/bin/env bash
# Run from the repository root. Each mode includes the preceding gates.
set -euo pipefail

case "${1:-}" in
  core|web|world|hud) mode=$1 ;;
  *) echo 'Usage: bash .agents/workflows/03_verify/check.sh core|web|world|hud' >&2; exit 2 ;;
esac

git status --short --branch --untracked-files=no
git rev-parse --short HEAD

check() {
  local started=$SECONDS
  printf 'Running %s\n' "$*"
  # Consume the entire stream so a truncated display cannot kill the test process.
  if "$@" 2>&1 | awk '
    /Tests +[0-9]+ passed|[0-9]+ passed \(|^Found [0-9]+ warnings|^Captured / {print; next}
    /FAIL|Error:|error TS|✘|^error / && ++errors <= 6 {print substr($0,1,200)}
  '; then
    printf 'PASS %s (%ss)\n' "$2" "$((SECONDS - started))"
  else
    printf 'FAIL %s. Run the command above for full diagnostics.\n' "$2" >&2
    return 1
  fi
}

check pnpm lint
check pnpm typecheck
check pnpm test
# Vite builds and preview servers share project locks. Keep these sequential.
check pnpm build
if [[ "$mode" == world || "$mode" == hud ]]; then
  shots=$(mktemp -d "${TMPDIR:-/tmp}/waterline.XXXXXXXX")
  printf 'Inspect all six PNGs in %s\n' "$shots"
  check pnpm lookdev:snap --out "$shots"
  if [[ "$mode" == hud ]]; then
    printf 'Compare controls against clean frames in %s/hud\n' "$shots"
    check pnpm lookdev:snap --hud --out "$shots/hud"
  fi
fi
if [[ "$mode" != core ]]; then
  check pnpm e2e
fi
git diff --check HEAD
