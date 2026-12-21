#!/bin/sh
# One command from model source to the game's GLB.
#
#   scripts/assets/build.sh <id> [--kiln <path>] [--blender <path>] [--res <px>]   build, sync and verify one asset
#   scripts/assets/build.sh --doctor                                              which modelling tools this machine has
#
# The source registered for <id> decides the path (see docs/studio/asset-pipeline.md):
#   src/<id>/<id>.kiln  Kiln model + atlas bake -> split lamp glass -> optimize
#   src/<id>/<id>.studio.mjs  Sculta + contact check + Hullyeah + paint/AO (set SCULTA, HULLYEAH) -> optimize
#   src/<id>/<id>.py    Blender (bpy) builder    -> optimize
# Both end in the same glTF Transform stage, manifest entry and consumer sync (`pnpm assets`).
set -eu

cd "$(dirname "$0")/../.."

found() { if command -v "$1" >/dev/null 2>&1; then printf '  %-10s %s\n' "$1" "$(command -v "$1")"; else printf '  %-10s not found\n' "$1"; fi; }

if [ "${1:-}" = "--doctor" ]; then
  echo "modelling tools (docs/studio/asset-pipeline.md has the install notes):"
  for tool in kiln sculta hullyeah solidcraft-cli blender ba node pnpm; do found "$tool"; done
  [ -n "${KILN:-}" ] && echo "  KILN=$KILN"
  exit 0
fi

if [ $# -lt 1 ]; then
  echo "usage: scripts/assets/build.sh <id> [--kiln <path>] [--blender <path>] [--res <px>] | --doctor" >&2
  exit 2
fi

pnpm assets build "$@"
pnpm assets sync
pnpm assets verify
