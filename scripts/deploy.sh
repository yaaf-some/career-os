#!/usr/bin/env bash
# Deploy the live stack from this checkout, with a backup and an automatic
# rollback (local CI / deploy). GHCR is not used: the images are built here.
#
#   scripts/deploy.sh [--project NAME] [--slug SLUG] [--services "app scanner"] [--no-pull-check]
#
#   --project NAME      compose project (default: career-os)
#   --slug SLUG         names the rollback tag <project>-<svc>:rollback-pre-SLUG
#                       (default: the short git SHA being deployed)
#   --services "A B"    services to build and restart (default: "app scanner")
#   --no-pull-check     skip the checkout checks (on main, clean, up to date with
#                       origin). For drills in a throwaway project only: refused
#                       for the live project (career-os).
#
# Steps: check the checkout, take the CI lock, back up the database, tag the running
# images as the rollback, build (low priority), recreate the services with
# --force-recreate, wait for them to be healthy and for /readyz to return 200, and
# check that each container runs the image the compose file names. If that fails,
# the old images are put back, recreated and checked the same way, and the exit
# status is non-zero. The database is never restored automatically: if the old image
# fails as well, the exact restore command is printed.
#
# Why the image check: `up` without --force-recreate keeps a container whose compose
# config is unchanged, even when the image name now points at a new build. The first
# live run reported success on the old containers; the check catches that.
#
# Why the re-exec: the checkout check fast-forwards this file. Bash keeps running the
# code it loaded, so if the update changed this script, the run re-executes the new
# one once, before the lock, and says so. DEPLOY_REEXECED=<sha> stops a second re-exec
# into the same commit. The run also re-execs when a library it sources changed.
#
# The CI lock (scripts/lib/ci-lock.sh) is taken once, before the backup, and held to
# the end, so the backup is no older than the deploy and no gate competes for the
# CPU. deploy.sh takes the lock itself: do NOT run it under scripts/queue.sh (it
# would wait on itself). Ctrl-C or SIGTERM releases the lock; if that happens after
# the restart but before the check finishes, a warning says how to roll back by hand.
#
# Environment:
#   COMPOSE_FILE         compose files (docker compose reads it), for example a drill override
#   DEPLOY_BACKUP_CMD    backup command (default: scripts/backup-db.sh). It must print
#                        a line "backup ok: <file> (...)" as backup-db.sh does.
#                        Drills only: refused for the live project (career-os).
#   DEPLOY_WAIT_SECS     how long to wait for health and /readyz (default 120)
set -euo pipefail

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SELF_DIR/.." && pwd)"
# shellcheck disable=SC1091
source "$SELF_DIR/lib/docker-env.sh"
# shellcheck disable=SC1091
source "$SELF_DIR/lib/ci-lock.sh"

WAIT_SECS="${DEPLOY_WAIT_SECS:-120}"
POLL_SECS="${DEPLOY_POLL_SECS:-2}"
LIVE_PROJECT="career-os"
PROJECT="$LIVE_PROJECT"
UNVERIFIED=0 # 1 from the restart until the new (or rolled-back) containers are checked
PHASE=forward # forward | rollback: which image the containers must run
LOCKED=0      # 1 while this run holds the CI lock
SLUG=""
SERVICES_STR="app"
PULL_CHECK=1
CFG=""
WHY=""
BACKUP_FILE=""
SAVED="" # services whose running image was tagged as the rollback
ORIG_ARGS=() # the arguments as given, for the re-exec after a self-update

log() { printf '%s\n' "$*"; }
err() { printf '%s\n' "$*" >&2; }
usage() { sed -n '/^# /p; /^#$/p' "$0" | sed -n '1,/^# *DEPLOY_WAIT_SECS/p' | sed 's/^# \{0,1\}//'; }

compose() { docker compose -p "$PROJECT" "$@"; }

image_of() { jq -r --arg s "$1" '.services[$s].image // empty' <<<"$CFG"; }

# host:port of the first published port, empty when the service publishes none.
hostport_of() {
  jq -r --arg s "$1" '[.services[$s].ports // [] | .[] | select((.published // "") != "")] | first // empty
    | "\(if (.host_ip // "") == "" or .host_ip == "0.0.0.0" then "127.0.0.1" else .host_ip end):\(.published)"' <<<"$CFG"
}

# -a: an exited container still tells which image to roll back to.
container_of() { compose ps -a -q "$1" 2>/dev/null | head -n 1; }

rollback_ref() { printf '%s-%s:rollback' "$PROJECT" "$1"; }

check_checkout() {
  local branch local_sha remote_sha
  branch="$(git rev-parse --abbrev-ref HEAD)"
  if [ "$branch" != main ]; then
    err "refusing to deploy: this checkout is on '$branch', not main (use --no-pull-check only for a drill)"
    return 1
  fi
  if [ -n "$(git status --porcelain)" ]; then
    err "refusing to deploy: the working tree has uncommitted changes"
    return 1
  fi
  git fetch --quiet origin main || { err "refusing to deploy: git fetch origin main failed"; return 1; }
  local_sha="$(git rev-parse HEAD)"
  remote_sha="$(git rev-parse origin/main)"
  [ "$local_sha" = "$remote_sha" ] && return 0
  if git merge-base --is-ancestor "$local_sha" "$remote_sha"; then
    log "main is behind origin/main; fast-forwarding"
    git merge --ff-only --quiet origin/main || { err "refusing to deploy: fast-forward failed"; return 1; }
    return 0
  fi
  err "refusing to deploy: main has commits that are not on origin/main (ahead or diverged)"
  return 1
}

# 0 when the update from old HEAD to new HEAD changed scripts/deploy.sh or a library
# it sources (scripts/lib/ci-lock.sh, scripts/lib/docker-env.sh): this process loaded
# those already. If git cannot tell (a diff error), it also says 0: the new code is
# then the safer one to run.
needs_reexec() {
  [ "$1" != "$2" ] && ! git diff --quiet "$1" "$2" -- scripts/deploy.sh scripts/lib/ci-lock.sh scripts/lib/docker-env.sh
}

run_backup() {
  local out status=0 path
  out="$(bash -c "${DEPLOY_BACKUP_CMD:-$SELF_DIR/backup-db.sh}" 2>&1)" || status=$?
  printf '%s\n' "$out"
  if [ "$status" -ne 0 ]; then
    err "backup failed (exit $status); nothing was built or changed"
    return 1
  fi
  path="$(printf '%s\n' "$out" | sed -n 's/.*backup ok: \(.*\) (.*/\1/p' | tail -n 1)"
  if [ -z "$path" ] || [ ! -f "$path" ]; then
    err "backup reported success but no backup file was found; nothing was built or changed"
    return 1
  fi
  BACKUP_FILE="$path"
  log "backup file: $BACKUP_FILE"
}

# Tag what each service runs now, so it can be put back.
tag_running() {
  local svc cid id
  for svc in "${SERVICES[@]}"; do
    cid="$(container_of "$svc")"
    id=""
    [ -n "$cid" ] && id="$(docker inspect -f '{{.Image}}' "$cid" 2>/dev/null || true)"
    if [ -z "$id" ]; then
      log "no running $svc container: no rollback image for it"
      continue
    fi
    docker tag "$id" "${PROJECT}-${svc}:rollback-pre-$SLUG"
    docker tag "$id" "$(rollback_ref "$svc")"
    SAVED="$SAVED $svc"
    log "rollback image for $svc: ${id#sha256:} (tags ${PROJECT}-${svc}:rollback, :rollback-pre-$SLUG)"
  done
}

# Point the compose image names back at the rollback images.
# Returns 1 at the first failed tag, after printing it and the restore hint. The
# tag is checked here, not left to set -e: a caller that tests this function's
# status (as roll_back does) turns set -e off inside it.
restore_tags() {
  local svc
  for svc in $SAVED; do
    if ! docker tag "$(rollback_ref "$svc")" "$(image_of "$svc")"; then
      err "ROLLBACK FAILED: could not retag $(image_of "$svc")"
      restore_hint
      return 1
    fi
  done
}

# The image the compose file names (forward), or the rollback image (rollback).
expected_ref() {
  if [ "$PHASE" = rollback ]; then rollback_ref "$1"; else image_of "$1"; fi
}

# Image ID behind a name or tag; empty if it does not exist.
image_id() { docker image inspect -f '{{.Id}}' "$1" 2>/dev/null || true; }

# Image ID the service's container runs; empty when it has no container.
running_id() {
  local cid
  cid="$(container_of "$1")"
  if [ -n "$cid" ]; then docker inspect -f '{{.Image}}' "$cid" 2>/dev/null || true; fi
}

# 0 once the service runs the expected image, is healthy and (when it publishes a
# port) /readyz returns 200.
wait_ready() {
  local svc="$1" cid state health hostport code deadline have want
  hostport="$(hostport_of "$svc")"
  deadline=$((SECONDS + WAIT_SECS))
  while :; do
    cid="$(container_of "$svc")"
    state=missing health=none
    if [ -n "$cid" ]; then
      read -r state health <<<"$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$cid" 2>/dev/null || echo 'missing none')"
      # A container that runs another image was not recreated: fail at once.
      have="$(docker inspect -f '{{.Image}}' "$cid" 2>/dev/null || true)"
      want="$(image_id "$(expected_ref "$svc")")"
      if [ -z "$want" ] || [ "$have" != "$want" ]; then
        WHY="$svc runs ${have#sha256:}, but $(expected_ref "$svc") is ${want#sha256:} (the container was not recreated)"
        return 1
      fi
    fi
    case "$state" in
      exited | dead | restarting)
        WHY="$svc container is $state"
        return 1
        ;;
    esac
    if [ "$health" = unhealthy ]; then
      WHY="$svc container is unhealthy"
      return 1
    fi
    if [ "$state" = running ] && { [ "$health" = healthy ] || [ "$health" = none ]; }; then
      [ -z "$hostport" ] && return 0
      code="$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://$hostport/readyz" || true)"
      [ "$code" = 200 ] && return 0
      WHY="$svc: http://$hostport/readyz returned ${code:-nothing}"
    else
      WHY="$svc is $state ($health)"
    fi
    if [ "$SECONDS" -ge "$deadline" ]; then
      WHY="$WHY after ${WAIT_SECS}s"
      return 1
    fi
    sleep "$POLL_SECS"
  done
}

wait_all() { # service names as arguments
  local svc
  for svc in "$@"; do
    wait_ready "$svc" || return 1
  done
}

build_images() { nice -n 10 docker compose -p "$PROJECT" build "${SERVICES[@]}"; }

# Run from the signal trap: say what state the stack may be in. Never rolls back itself.
warn_unverified() {
  local svc
  err ""
  err "INTERRUPTED after the restart: the new containers were NOT verified (health and /readyz)."
  if [ -z "$SAVED" ]; then
    err "There was no earlier image to roll back to. Check: docker compose -p $PROJECT ps"
    return 0
  fi
  err "To roll back by hand to the images from before this deploy:"
  for svc in $SAVED; do
    err "  docker tag $(rollback_ref "$svc") $(image_of "$svc")"
  done
  err "  docker compose -p $PROJECT up -d --no-deps --force-recreate$SAVED"
  err "To keep the new build instead, check: docker compose -p $PROJECT ps; curl http://127.0.0.1:<port>/readyz"
  [ -n "$BACKUP_FILE" ] && err "Backup taken before this deploy: $BACKUP_FILE"
  return 0
}

# INT/TERM: warn if the stack is unverified, then exit; the EXIT trap releases the lock.
on_signal() {
  trap - INT TERM
  [ "$UNVERIFIED" = 1 ] && warn_unverified
  exit "$1"
}

# Prints the image ID of each compose name and of the container running it. Returns
# 1 (with WHY set) if they differ, so a stale container cannot be reported as deployed.
report() {
  local svc name_id run_id cid
  for svc in "${SERVICES[@]}"; do
    name_id="$(image_id "$(image_of "$svc")")"
    run_id="$(running_id "$svc")"
    if [ -z "$name_id" ] || [ "$run_id" != "$name_id" ]; then
      WHY="$svc: the container runs ${run_id#sha256:}, not $(image_of "$svc") (${name_id#sha256:})"
      return 1
    fi
  done
  log "deployed git ${SHA} to project ${PROJECT}"
  for svc in "${SERVICES[@]}"; do
    name_id="$(image_id "$(image_of "$svc")")"
    run_id="$(running_id "$svc")"
    cid="$(container_of "$svc")"
    log "  $svc: $(image_of "$svc") is ${name_id#sha256:} (created $(docker image inspect -f '{{.Created}}' "$name_id" 2>/dev/null || echo unknown)); container ${cid:0:12} runs ${run_id#sha256:}: equal"
  done
  log "backup: $BACKUP_FILE"
}

restore_hint() {
  err "The database was NOT restored. If the new build changed it (a migration) and the old"
  err "image cannot read it, restore the backup yourself (this replaces the live database):"
  err "  docker compose -p $PROJECT stop app"
  err "  docker run --rm -v ${PROJECT}_career_os_db:/v -v '$(dirname "$BACKUP_FILE")':/b:ro alpine:3 \\"
  err "    sh -c 'cp /b/$(basename "$BACKUP_FILE") /v/career-os.db && rm -f /v/career-os.db-wal /v/career-os.db-shm && chown 65532:65532 /v/career-os.db'"
  err "  docker compose -p $PROJECT start app"
  err "(with Litestream running, follow the restore steps in docs/architecture.md instead)"
}

roll_back() {
  local svc missing=""
  for svc in "${SERVICES[@]}"; do
    case " $SAVED " in *" $svc "*) ;; *) missing="$missing $svc" ;; esac
  done
  if [ -n "$missing" ]; then
    UNVERIFIED=0
    err "DEPLOY FAILED ($WHY) and there is no earlier image to roll back to for:$missing."
    return 1
  fi
  err "DEPLOY FAILED: $WHY"
  err "rolling back to the previous images:$SAVED"
  if ! restore_tags; then
    UNVERIFIED=0
    return 1
  fi
  PHASE=rollback
  # shellcheck disable=SC2086
  if compose up -d --no-deps --force-recreate $SAVED && wait_all $SAVED; then
    UNVERIFIED=0
    err "ROLLED BACK: the previous images are running and ready. Deploy failed, exit 1."
    return 1
  fi
  UNVERIFIED=0
  err "ROLLBACK FAILED: $WHY"
  restore_hint
  return 1
}

main() {
  ORIG_ARGS=("$@")
  while [ $# -gt 0 ]; do
    case "$1" in
      --project) PROJECT="${2:?--project needs a name}"; shift 2 ;;
      --slug) SLUG="${2:?--slug needs a value}"; shift 2 ;;
      --services) SERVICES_STR="${2:?--services needs a list}"; shift 2 ;;
      --no-pull-check) PULL_CHECK=0; shift ;;
      -h | --help) usage; return 0 ;;
      *) err "unknown argument: $1"; usage >&2; return 2 ;;
    esac
  done
  read -r -a SERVICES <<<"$SERVICES_STR"
  [ "${#SERVICES[@]}" -gt 0 ] || { err "no services given"; return 2; }
  case "$SLUG" in *[!A-Za-z0-9._-]*) err "--slug may only use letters, digits, . _ -"; return 2 ;; esac

  # The drill switches must not be able to deploy a branch to the live stack
  # or skip its real backup.
  if [ "$PROJECT" = "$LIVE_PROJECT" ]; then
    [ "$PULL_CHECK" = 1 ] || { err "refusing: --no-pull-check is for drills; the live project ($LIVE_PROJECT) is always checked"; return 2; }
    [ -z "${DEPLOY_BACKUP_CMD:-}" ] || { err "refusing: DEPLOY_BACKUP_CMD is for drills; the live project ($LIVE_PROJECT) always uses scripts/backup-db.sh"; return 2; }
  fi

  cd "$REPO_DIR"
  career_os_docker_env
  command -v jq >/dev/null || { err "jq is required"; return 1; }
  if [ "$PULL_CHECK" = 1 ]; then
    local before now
    before="$(git rev-parse HEAD)"
    check_checkout || return 1
    now="$(git rev-parse HEAD)"
    # Before the lock, the backup, the tags, the build and the up: the new script
    # runs the whole deploy, and this process must not do any of it first. The guard is
    # the SHA this run was re-exec'd into, so a stale DEPLOY_REEXECED from another
    # update cannot suppress a needed re-exec, and the re-exec'd run (HEAD == guard)
    # never re-execs again.
    if [ "${DEPLOY_REEXECED:-}" != "$now" ] && needs_reexec "$before" "$now"; then
      log "scripts/deploy.sh or a library it sources changed in the update: re-executing the new version"
      export DEPLOY_REEXECED="$now"
      exec bash "$REPO_DIR/scripts/deploy.sh" ${ORIG_ARGS[@]+"${ORIG_ARGS[@]}"}
    fi
  fi
  SHA="$(git rev-parse --short HEAD)"
  SLUG="${SLUG:-$SHA}"
  CFG="$(compose config --format json)" || { err "docker compose config failed"; return 1; }
  local svc
  for svc in "${SERVICES[@]}"; do
    [ -n "$(image_of "$svc")" ] || { err "service '$svc' has no image in the compose config"; return 1; }
  done
  export CAREER_OS_CONTAINER="${CAREER_OS_CONTAINER:-${PROJECT}-app-1}"

  # One lock for the whole deploy, taken before the backup. The lock is released
  # only by a run that took it (LOCKED), so a timeout never deletes another
  # holder's lock. EXIT also covers INT/TERM, which go through on_signal.
  acquire_lock || { err "could not take the CI lock; nothing was changed"; return 1; }
  LOCKED=1
  trap 'on_signal 130' INT
  trap 'on_signal 143' TERM

  log "deploying git $SHA to project $PROJECT: ${SERVICES[*]}"
  run_backup || return 1
  tag_running
  if ! build_images; then
    err "BUILD FAILED: nothing was restarted; the running stack is untouched."
    # Put the compose names back. A failed retag is reported by restore_tags
    # (ROLLBACK FAILED and the restore hint) and makes the run fail with it.
    restore_tags || return 1
    return 1
  fi
  UNVERIFIED=1
  PHASE=forward
  if compose up -d --no-deps --force-recreate "${SERVICES[@]}" && wait_all "${SERVICES[@]}" && report; then
    UNVERIFIED=0
    return 0
  fi
  [ -n "$WHY" ] || WHY="docker compose up failed"
  roll_back
}

# Last line of every run, on every exit path (including signals and errexit): the exit
# status. It must read $? first. `main` is NOT called on the left of `||`: bash
# suspends set -e for the whole body of a function in that position, so a failed
# docker tag or cd would not stop the deploy.
finish() {
  local rc=$?
  if [ "$LOCKED" = 1 ]; then release_lock; fi
  log "deploy.sh exit $rc"
}

if [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then
  trap finish EXIT
  main "$@"
  exit 0
fi
