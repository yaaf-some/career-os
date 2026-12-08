#!/usr/bin/env bash
# Run a heavy command in the same queue as the CI gate (local CI / deploy).
#
#   scripts/queue.sh npm test --prefix web
#   scripts/queue.sh cargo test
#   scripts/queue.sh npx playwright test
#
# Waits for any running gate (or another queued run) to finish, runs the
# command, then lets the next one start. The gate watcher also stays idle
# while you hold the lock. Do not queue scripts/deploy.sh: it takes
# the same lock and would wait on you forever.
set -uo pipefail
[ $# -gt 0 ] || { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
# shellcheck disable=SC1091
source "$(dirname "$0")/lib/ci-lock.sh"
acquire_lock || exit 2
trap release_lock EXIT
# Low priority, like the gate: the live app and Ollama run on this machine.
nice -n 10 "$@"
