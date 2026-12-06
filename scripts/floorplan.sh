#!/usr/bin/env bash
# Floorplan helper for this repo (docs/floorplan.md has the full guide).
#
#   scripts/floorplan.sh check    # is tools/floorplan initialised at the pinned commit?
#   scripts/floorplan.sh status   # is there a map yet? (local, no model, no network)
#   scripts/floorplan.sh scan     # re-scan the repo (local, no model, no network)
#
# Making or refreshing the map needs Claude Code (or Codex) to read the code and
# write its names. This script never calls a model: it only runs the free, local
# steps. See docs/floorplan.md for asking the agent.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
SUB="$ROOT/tools/floorplan"
SKILL="$SUB/skills/floorplan/scripts"
PINNED="94f81b463b7617e06d873ac71323ce71644c8399"

need_submodule() {
  if [ ! -f "$SKILL/scan.mjs" ]; then
    echo "tools/floorplan is not initialised. Run: git submodule update --init tools/floorplan" >&2
    exit 1
  fi
}

case "${1:-help}" in
  check)
    need_submodule
    head="$(git -C "$SUB" rev-parse HEAD)"
    if [ "$head" = "$PINNED" ]; then
      echo "ok: tools/floorplan is at the pinned commit (floorplan--v0.11.0)"
    else
      echo "tools/floorplan is at $head, expected $PINNED. Run: git submodule update tools/floorplan" >&2
      exit 1
    fi
    ;;
  status)
    need_submodule
    FLOORPLAN_UNATTENDED=1 node "$SKILL/status.mjs" "$ROOT"
    ;;
  scan)
    need_submodule
    FLOORPLAN_UNATTENDED=1 node "$SKILL/scan.mjs" "$ROOT"
    ;;
  help | -h | --help | *)
    sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
    ;;
esac
