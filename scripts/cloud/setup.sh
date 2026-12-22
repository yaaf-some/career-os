#!/usr/bin/env bash
# Setup script for the `career-os` Claude Code cloud environment (docs/runbooks/cloud-sessions.md).
# Runs as root on a fresh container, from the repository root, before the session starts.
# Every step warns instead of failing, so one broken step never blocks a session.
#
#   bash scripts/cloud/setup.sh            everything (web checks + studio asset tools)
#   bash scripts/cloud/setup.sh --web      only what the web checks need
#   bash scripts/cloud/setup.sh --studio   only the studio asset tools
#
# Studio tools match the Mac's (docs/studio/asset-pipeline.md): Sculta v0.4.7, Hullyeah and
# Jolteon at pinned commits, built from source with cargo, and Blender 5.3.1 as the `bpy`
# wheel from PyPI behind a small `blender` command (scripts/cloud/blender-bpy). Hosts needed
# beyond the defaults: github.com and release-assets.githubusercontent.com (already allowed).
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 0

SCULTA_TAG=v0.4.7
HULLYEAH_REV=8f1f97c746dcc5f4b2a5a5c859e2705a7d86d4ec
JOLTEON_REV=211fdc43be42782a6597f5432a77b14f6e5b5b29
BPY_VERSION=5.3.1
STUDIO_HOME=/opt/studio

warn() { echo "setup: WARNING: $*" >&2; }
step() { echo "setup: $*"; }
start=$(date +%s)

# --- Web checks (unchanged from the earlier inline script) ---------------------------------
if [ "${1:-}" != "--studio" ]; then
step "pnpm install"
pnpm install --frozen-lockfile || warn "pnpm install failed"
step "apt: gitleaks shellcheck"
{ apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq gitleaks shellcheck >/dev/null; } \
  || warn "apt install failed"
# Both engines at the lockfile's Playwright version: the image's Chromium can be older than the
# pinned one, and WebKit needs system libraries the image doesn't have (--with-deps, uses apt).
step "Playwright Chromium and WebKit, with system libraries"
pnpm --filter @career-os/web exec playwright install --with-deps webkit chromium >/dev/null \
  || warn "Playwright browser install failed"
fi

[ "${1:-}" = "--web" ] && { step "done (web only) in $(( $(date +%s) - start ))s"; exit 0; }

# --- Studio asset tools ---------------------------------------------------------------------
# Rust tools build in parallel (about 2 minutes on 4 vCPU); bpy installs meanwhile.
if command -v cargo >/dev/null 2>&1; then
  step "cargo: sculta $SCULTA_TAG, hullyeah, jolteon (background)"
  mkdir -p "$STUDIO_HOME/logs"
  base=https://github.com/wrong-nebula
  ( cargo install --quiet --locked --root /usr/local --git "$base/sculta" --tag "$SCULTA_TAG" sculta-cli \
      >"$STUDIO_HOME/logs/sculta.log" 2>&1 || warn "sculta build failed (see $STUDIO_HOME/logs)" ) &
  ( cargo install --quiet --locked --root /usr/local --git "$base/hullyeah" --rev "$HULLYEAH_REV" hullyeah-cli \
      >"$STUDIO_HOME/logs/hullyeah.log" 2>&1 || warn "hullyeah build failed (see $STUDIO_HOME/logs)" ) &
  ( cargo install --quiet --locked --root /usr/local --git "$base/jolteon" --rev "$JOLTEON_REV" jolteon-cli \
      >"$STUDIO_HOME/logs/jolteon.log" 2>&1 || warn "jolteon build failed (see $STUDIO_HOME/logs)" ) &
else
  warn "cargo not found; Sculta, Hullyeah and Jolteon not installed"
fi

step "bpy $BPY_VERSION (Python 3.13 venv in $STUDIO_HOME/bpy)"
if ! command -v uv >/dev/null 2>&1; then
  python3 -m pip install --quiet --break-system-packages uv >/dev/null 2>&1 || warn "uv install failed"
  export PATH="$HOME/.local/bin:$PATH"
fi
if uv venv --quiet --python 3.13 "$STUDIO_HOME/bpy" \
  && uv pip install --quiet --python "$STUDIO_HOME/bpy/bin/python" "bpy==$BPY_VERSION"; then
  install -m 0755 scripts/cloud/blender-bpy /usr/local/bin/blender
else
  warn "bpy install failed; Blender-built assets (.py sources) will not build"
fi

wait
for t in sculta hullyeah jolteon blender; do
  if command -v "$t" >/dev/null 2>&1; then step "ok: $t"; else warn "missing: $t"; fi
done
step "done in $(( $(date +%s) - start ))s"
exit 0
