#!/usr/bin/env bash
# Deploy the live stack from this checkout, with a backup and an automatic
# rollback (EVO-30). GHCR is not used: the images are built here.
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
# images as the rollback, build (low priority), restart the services, wait for them
# to be healthy and for /readyz to return 200. If that fails, the old images are put
# back and checked the same way, and the exit status is non-zero. The database is
# never restored automatically: if the old image fails as well, the exact restore
# command is printed.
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
SLUG=""
SERVICES_STR="app scanner"
PULL_CHECK=1
CFG=""
WHY=""
BACKUP_FILE=""
SAVED="" # services whose running image was tagged as the rollback

log() { printf '%s\n' "$*"; }
err() { printf '%s\n' "$*" >&2; }
usage() { sed -n '2,32p' "$0" | sed 's/^# \{0,1\}//'; }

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
restore_tags() {
  local svc
  for svc in $SAVED; do
    docker tag "$(rollback_ref "$svc")" "$(image_of "$svc")"
  done
}

# 0 once the service is healthy and (when it publishes a port) /readyz returns 200.
wait_ready() {
  local svc="$1" cid state health hostport code deadline
  hostport="$(hostport_of "$svc")"
  deadline=$((SECONDS + WAIT_SECS))
  while :; do
    cid="$(container_of "$svc")"
    state=missing health=none
    if [ -n "$cid" ]; then
      read -r state health <<<"$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$cid" 2>/dev/null || echo 'missing none')"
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

wait_all() {
  local svc
  for svc in "${SERVICES[@]}"; do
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

report() {
  local svc cid id
  log "deployed git ${SHA} to project ${PROJECT}"
  for svc in "${SERVICES[@]}"; do
    cid="$(container_of "$svc")"
    id="$(docker inspect -f '{{.Image}}' "$cid" 2>/dev/null || true)"
    log "  $svc: image ${id#sha256:} created $(docker image inspect -f '{{.Created}}' "$id" 2>/dev/null || echo unknown)"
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
  if [ -z "$SAVED" ]; then
    UNVERIFIED=0
    err "DEPLOY FAILED ($WHY) and there is no earlier image to roll back to."
    return 1
  fi
  err "DEPLOY FAILED: $WHY"
  err "rolling back to the previous images:$SAVED"
  restore_tags
  # shellcheck disable=SC2086
  if compose up -d --no-deps --force-recreate $SAVED && wait_all; then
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
  [ "$PULL_CHECK" = 1 ] && { check_checkout || return 1; }
  SHA="$(git rev-parse --short HEAD)"
  SLUG="${SLUG:-$SHA}"
  CFG="$(compose config --format json)" || { err "docker compose config failed"; return 1; }
  local svc
  for svc in "${SERVICES[@]}"; do
    [ -n "$(image_of "$svc")" ] || { err "service '$svc' has no image in the compose config"; return 1; }
  done
  export CAREER_OS_CONTAINER="${CAREER_OS_CONTAINER:-${PROJECT}-app-1}"

  # One lock for the whole deploy, taken before the backup. The traps are set only
  # after the lock is ours, so a timeout never deletes another holder's lock; EXIT
  # also covers INT/TERM, which go through on_signal.
  acquire_lock || { err "could not take the CI lock; nothing was changed"; return 1; }
  trap release_lock EXIT
  trap 'on_signal 130' INT
  trap 'on_signal 143' TERM

  log "deploying git $SHA to project $PROJECT: ${SERVICES[*]}"
  run_backup || return 1
  tag_running
  if ! build_images; then
    restore_tags
    err "BUILD FAILED: nothing was restarted; the running stack is untouched."
    return 1
  fi
  UNVERIFIED=1
  if compose up -d --no-deps "${SERVICES[@]}" && wait_all; then
    UNVERIFIED=0
    report
    return 0
  fi
  [ -n "$WHY" ] || WHY="docker compose up failed"
  roll_back
}

if [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then
  main "$@"
  exit $?
fi
