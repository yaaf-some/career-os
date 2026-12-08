#!/usr/bin/env bash
# The one lock for heavy work on this Mac (local CI / deploy): a CI gate, or your own
# test/build run through scripts/queue.sh. One at a time, so they never fight
# over CPU and RAM (that made timing-sensitive tests flake). Sourced, not run.

LOCK_DIR="${CAREER_OS_CI_LOCK:-$HOME/.career-os-ci/lock}"
LOCK_MAX_WAIT="${CAREER_OS_LOCK_MAX_WAIT:-3600}"

acquire_lock() {
  mkdir -p "$(dirname "$LOCK_DIR")"
  local waited=0 told=0
  while ! mkdir "$LOCK_DIR" 2>/dev/null; do
    local pid
    pid="$(cat "$LOCK_DIR/pid" 2>/dev/null || true)"
    if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
      rm -rf "$LOCK_DIR" # the holder died
      continue
    fi
    [ "$told" = 0 ] && { echo "waiting for another gate or queued run (pid ${pid:-?})…" >&2; told=1; }
    [ "$waited" -ge "$LOCK_MAX_WAIT" ] && { echo "gave up waiting for the lock" >&2; return 1; }
    sleep "${CAREER_OS_LOCK_POLL:-5}"
    waited=$((waited + ${CAREER_OS_LOCK_POLL:-5}))
  done
  echo $$ >"$LOCK_DIR/pid"
}

release_lock() { rm -rf "$LOCK_DIR"; }
