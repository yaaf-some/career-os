#!/usr/bin/env bash
# Tests for scripts/deploy.sh (EVO-30). No Docker daemon, no network: a fake
# `docker` and `curl` on PATH, a real throwaway git repo with a bare "origin".
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2

fail=0
assert_eq() { # name expected actual
  if [ "$2" != "$3" ]; then echo "FAIL $1: expected '$2', got '$3'"; fail=1; else echo "ok   $1"; fi
}

tmp="$(mktemp -d)"
# Background processes a test starts (the decoy, the lock holder) die on every exit
# path: the end, an interrupt, or a signal. A failed assertion does not exit, so the
# end of the run covers it.
decoy="" holder=""
# shellcheck disable=SC2329 # run by the EXIT trap below
cleanup() {
  [ -n "$decoy" ] && kill "$decoy" 2>/dev/null
  [ -n "$holder" ] && kill "$holder" 2>/dev/null
  rm -rf "$tmp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
fakebin="$tmp/bin"
mkdir -p "$fakebin"
export CAREER_OS_CI_HOME="$tmp/ci-home" CAREER_OS_CI_LOCK="$tmp/lock" CAREER_OS_LOCK_POLL=1
# A deploy that finds the lock held gives up after this many seconds instead of hanging.
export CAREER_OS_LOCK_MAX_WAIT=60

# --- fakes ---------------------------------------------------------------------
# State lives in $FAKE_STATE: tags/<name> = image id, running/<svc> = image id the
# container runs, calls = every docker/curl call.
cat >"$fakebin/docker" <<'FAKE'
#!/usr/bin/env bash
S="$FAKE_STATE"
echo "docker $*" >>"$S/calls"
key() { printf '%s' "$1" | tr '/:' '__'; }
resolve() { if [ -f "$S/tags/$(key "$1")" ]; then cat "$S/tags/$(key "$1")"; else printf '%s' "$1"; fi; }
image_of() { jq -r --arg s "$1" '.services[$s].image' "$S/config.json"; }
case "$1" in
  context) echo default ;;
  info) ;;
  tag)
    [ "$3" = "${FAKE_TAG_FAIL:-}" ] && exit 1
    resolve "$2" >"$S/tags/$(key "$3")"
    ;;
  inspect)
    cid="${4:-}"
    svc="${cid#cid-}"
    id="$(cat "$S/running/$svc" 2>/dev/null)"
    case "$3" in
      '{{.Image}}') echo "$id" ;;
      *)
        case " $FAKE_UNHEALTHY_IDS " in *" $id "*) echo "running unhealthy"; exit 0 ;; esac
        case " $FAKE_STARTING_IDS " in *" $id "*) echo "running starting"; exit 0 ;; esac
        case " $FAKE_EXITED_IDS " in *" $id "*) echo "exited none"; exit 0 ;; esac
        echo "running healthy"
        ;;
    esac
    ;;
  image)
    # image inspect -f FORMAT NAME
    case "$4" in
      '{{.Id}}') resolve "$5" ;;
      *) echo "2026-12-02T00:00:00Z" ;;
    esac
    ;;
  compose)
    shift 3 # compose -p NAME
    sub="$1"
    shift
    case "$sub" in
      config) cat "$S/config.json" ;;
      ps)
        svc="${*: -1}"
        [ -f "$S/running/$svc" ] || exit 0
        id="$(cat "$S/running/$svc")"
        # An exited container is listed only with -a.
        case " $FAKE_EXITED_IDS " in *" $id "*) case " $* " in *" -a "*) ;; *) exit 0 ;; esac ;; esac
        echo "cid-$svc"
        ;;
      build)
        for svc in "$@"; do
          [ "$svc" = "${FAKE_BUILD_FAIL:-}" ] && exit 1
          echo "sha256:new" >"$S/tags/$(key "$(image_of "$svc")")"
        done
        ;;
      up)
        for svc in "$@"; do
          case "$svc" in -*) continue ;; esac
          id="$(resolve "$(image_of "$svc")")"
          [ "${FAKE_UP_FAIL:-}" = 1 ] && [ "$id" = sha256:new ] && exit 1
          # FAKE_STALE=<id>: like a compose up that keeps the old container, the
          # container is not switched to that image.
          if [ -n "${FAKE_STALE:-}" ] && [ "$id" = "$FAKE_STALE" ]; then continue; fi
          echo "$id" >"$S/running/$svc"
        done
        ;;
    esac
    ;;
  *) echo "unexpected docker call: $*" >&2; exit 9 ;;
esac
FAKE
cat >"$fakebin/curl" <<'FAKE'
#!/usr/bin/env bash
echo "curl $*" >>"$FAKE_STATE/calls"
id="$(cat "$FAKE_STATE/running/app" 2>/dev/null)"
case " $FAKE_BAD_IDS " in *" $id "*) printf 503 ;; *) printf 200 ;; esac
FAKE
chmod +x "$fakebin/docker" "$fakebin/curl"

# --- fixture repo: bare origin + a checkout with the scripts under test ---------
git init -q --bare "$tmp/origin.git"
git clone -q "$tmp/origin.git" "$tmp/work" 2>/dev/null
mkdir -p "$tmp/work/scripts/lib"
cp scripts/deploy.sh "$tmp/work/scripts/"
cp scripts/lib/docker-env.sh scripts/lib/ci-lock.sh "$tmp/work/scripts/lib/"
# Stand-in for the real backup script, used when DEPLOY_BACKUP_CMD is unset (live project).
cat >"$tmp/work/scripts/backup-db.sh" <<'FAKE'
#!/usr/bin/env bash
touch "$FAKE_STATE/backup-ran"
echo "backup ok: $FAKE_STATE/backup.db (0 bytes, 1 jobs)"
FAKE
chmod +x "$tmp/work/scripts/backup-db.sh"
(
  cd "$tmp/work" && git config user.email a@example.com && git config user.name t
  git checkout -q -b main && git add . && git commit -q -m base && git push -q origin main
) >/dev/null 2>&1
work="$tmp/work"
# A commit on origin's main, made in a scratch clone: push_upstream NAME FILE TEXT
push_upstream() {
  git clone -q "$tmp/origin.git" "$tmp/$1" 2>/dev/null
  (cd "$tmp/$1" && git config user.email a@example.com && git config user.name t &&
    echo "$3" >>"$2" && git add -A && git commit -q -m "upstream $1" && git push -q origin main) >/dev/null 2>&1
}
# 1-based line number of the first match of PATTERN in FILE (empty when none)
line_of() { grep -n -- "$1" "$2" | head -n 1 | cut -d: -f1; }

# --- scenario runner -----------------------------------------------------------
reset_state() {
  export FAKE_STATE="$tmp/state"
  rm -rf "$FAKE_STATE" "$tmp/lock"
  mkdir -p "$FAKE_STATE/tags" "$FAKE_STATE/running"
  cat >"$FAKE_STATE/config.json" <<'JSON'
{"services":{
 "app":{"image":"ghcr.io/x/career-os-app:latest","ports":[{"host_ip":"127.0.0.1","target":8080,"published":"18380"}]},
 "scanner":{"image":"ghcr.io/x/career-os-scanner:latest","ports":null}}}
JSON
  for s in app scanner; do
    echo sha256:old >"$FAKE_STATE/running/$s"
    echo sha256:old >"$FAKE_STATE/tags/ghcr.io_x_career-os-${s}_latest"
  done
  : >"$FAKE_STATE/backup.db"
  : >"$FAKE_STATE/calls"
  export FAKE_BAD_IDS="" FAKE_UNHEALTHY_IDS="" FAKE_STARTING_IDS="" FAKE_EXITED_IDS="" FAKE_BUILD_FAIL="" FAKE_UP_FAIL="" FAKE_STALE="" FAKE_TAG_FAIL=""
  # The command runs in deploy.sh's shell, where FAKE_STATE is set: keep it unexpanded.
  # shellcheck disable=SC2016
  export DEPLOY_BACKUP_CMD='touch "$FAKE_STATE/backup-ran"; echo "backup ok: $FAKE_STATE/backup.db (0 bytes, 1 jobs)"'
  export DEPLOY_WAIT_SECS=1 DEPLOY_POLL_SECS=1
}
# Scenarios run in the drill project: the live one refuses the drill switches.
deploy() { # args -> exit code; output in $tmp/out
  (cd "$work" && PATH="$fakebin:$PATH" bash scripts/deploy.sh --project career-os-drill "$@" >"$tmp/out" 2>&1; echo $?)
}
deploy_live() { # the live project (the default), no drill environment
  (cd "$work" && env -u DEPLOY_BACKUP_CMD PATH="$fakebin:$PATH" bash scripts/deploy.sh "$@" >"$tmp/out" 2>&1; echo $?)
}
lock_gone() { [ -e "$CAREER_OS_CI_LOCK" ] && echo no || echo yes; }
has() { grep -q -- "$1" "$2" && echo yes || echo no; }
running() { cat "$FAKE_STATE/running/$1"; }
tagged() { cat "$FAKE_STATE/tags/$1" 2>/dev/null || echo none; }
calls_matching() { grep -c -- "$1" "$FAKE_STATE/calls" || true; }

# 1. success
reset_state
assert_eq "success: exit 0" "0" "$(deploy --slug t1)"
assert_eq "success: new image is running" "sha256:new sha256:new" "$(running app) $(running scanner)"
assert_eq "success: :rollback is the old image" "sha256:old" "$(tagged career-os-drill-app_rollback)"
assert_eq "success: :rollback-pre-slug is the old image" "sha256:old" "$(tagged career-os-drill-scanner_rollback-pre-t1)"
assert_eq "success: backup ran" "yes" "$([ -f "$FAKE_STATE/backup-ran" ] && echo yes || echo no)"
assert_eq "success: backup path printed" "yes" "$(has "backup file: $FAKE_STATE/backup.db" "$tmp/out")"
assert_eq "success: git sha and image reported" "yes" "$(has "deployed git .* to project career-os-drill" "$tmp/out")"
assert_eq "success: /readyz was probed on the compose port" "1" "$(calls_matching 'curl .*127.0.0.1:18380/readyz')"
assert_eq "success: the build ran" "1" "$(calls_matching 'build app scanner')"
assert_eq "success: the CI lock is released" "yes" "$(lock_gone)"
assert_eq "success: forward up forces a recreate" "1" "$(calls_matching 'up -d --no-deps --force-recreate app scanner')"
assert_eq "success: both containers run the image the compose name points at" "2" "$(grep -c 'runs new: equal' "$tmp/out")"
assert_eq "success: the script ends with its exit status" "deploy.sh exit 0" "$(tail -n 1 "$tmp/out")"

# 1b. the live project (default name) with no drill switches: real backup script, checkout checks
reset_state
assert_eq "live project: exit 0" "0" "$(deploy_live --slug live1)"
assert_eq "live project: rollback tags use the career-os names" "sha256:old" "$(tagged career-os-app_rollback)"
assert_eq "live project: the backup script ran" "yes" "$([ -f "$FAKE_STATE/backup-ran" ] && echo yes || echo no)"
reset_state
assert_eq "live project: --no-pull-check is refused" "2" "$(deploy_live --no-pull-check)"
assert_eq "live project: --no-pull-check says why" "yes" "$(has "no-pull-check is for drills" "$tmp/out")"
assert_eq "live project: --no-pull-check changed nothing" "0" "$(calls_matching 'build')"
reset_state
assert_eq "live project: DEPLOY_BACKUP_CMD is refused" "2" "$(cd "$work" && PATH="$fakebin:$PATH" bash scripts/deploy.sh >"$tmp/out" 2>&1; echo $?)"
assert_eq "live project: DEPLOY_BACKUP_CMD says why" "yes" "$(has "DEPLOY_BACKUP_CMD is for drills" "$tmp/out")"
assert_eq "live project: DEPLOY_BACKUP_CMD refusal ran no backup" "no" "$([ -f "$FAKE_STATE/backup-ran" ] && echo yes || echo no)"

# 2. /readyz fails on the new image: rolled back
reset_state
FAKE_BAD_IDS="sha256:new"
assert_eq "readyz failure: non-zero exit" "1" "$(deploy --slug t2)"
assert_eq "readyz failure: says rolled back" "yes" "$(has "ROLLED BACK" "$tmp/out")"
assert_eq "readyz failure: old image runs again" "sha256:old sha256:old" "$(running app) $(running scanner)"
assert_eq "readyz failure: compose names point at the old image" "sha256:old" "$(tagged ghcr.io_x_career-os-app_latest)"
assert_eq "readyz failure: no database restore was run" "0" "$(calls_matching 'docker run')"
assert_eq "readyz failure: the CI lock is released" "yes" "$(lock_gone)"

# 2a. stale container: up keeps the old container, the check fails, rolls back
reset_state
FAKE_STALE=sha256:new
assert_eq "stale container: non-zero exit" "1" "$(deploy --slug stale1)"
assert_eq "stale container: says the container was not recreated" "yes" "$(has "was not recreated" "$tmp/out")"
assert_eq "stale container: names the image it runs and the one expected" "yes" "$(has "runs old, but .* is new" "$tmp/out")"
assert_eq "stale container: rolled back" "yes" "$(has "ROLLED BACK" "$tmp/out")"
assert_eq "stale container: old image runs" "sha256:old sha256:old" "$(running app) $(running scanner)"
assert_eq "stale container: the forward and the rollback up both force a recreate" "2" "$(calls_matching 'up -d --no-deps --force-recreate app scanner')"
assert_eq "stale container: final line is the exit status" "deploy.sh exit 1" "$(tail -n 1 "$tmp/out")"
assert_eq "stale container: the CI lock is released" "yes" "$(lock_gone)"

# 2c. stale on the rollback too: the new build runs, the rollback is not applied,
# so the run fails with the restore hint and never reports success
reset_state
FAKE_BAD_IDS="sha256:new"
FAKE_STALE=sha256:old
assert_eq "stale rollback: non-zero exit" "1" "$(deploy)"
assert_eq "stale rollback: says the rollback failed" "yes" "$(has "ROLLBACK FAILED" "$tmp/out")"
assert_eq "stale rollback: prints the restore hint" "yes" "$(has "cp /b/" "$tmp/out")"
assert_eq "stale rollback: the new container still runs (not reported as rolled back)" "sha256:new" "$(running app)"
assert_eq "stale rollback: no success line" "0" "$(grep -c 'deployed git' "$tmp/out")"
assert_eq "stale rollback: final line is the exit status" "deploy.sh exit 1" "$(tail -n 1 "$tmp/out")"

# 2b. an unhealthy container fails fast and rolls back too
reset_state
FAKE_UNHEALTHY_IDS="sha256:new"
assert_eq "unhealthy: non-zero exit" "1" "$(deploy)"
assert_eq "unhealthy: rolled back" "sha256:old" "$(running app)"

# 3. the rollback also fails: restore command printed, database untouched
reset_state
FAKE_BAD_IDS="sha256:new sha256:old"
assert_eq "failed rollback: non-zero exit" "1" "$(deploy --slug t3)"
assert_eq "failed rollback: says so" "yes" "$(has "ROLLBACK FAILED" "$tmp/out")"
assert_eq "failed rollback: prints the restore command with the backup file" "yes" "$(has "cp /b/backup.db /v/career-os.db" "$tmp/out")"
assert_eq "failed rollback: names the project volume" "yes" "$(has "career-os-drill_career_os_db" "$tmp/out")"
assert_eq "failed rollback: database is not restored automatically" "0" "$(calls_matching 'docker run')"

# 4. docker compose up fails on the new image: rolled back
reset_state
FAKE_UP_FAIL=1
assert_eq "up failure: non-zero exit" "1" "$(deploy)"
assert_eq "up failure: rolled back" "sha256:old sha256:old" "$(running app) $(running scanner)"

# 5. a failed build touches nothing and puts the image names back
reset_state
FAKE_BUILD_FAIL=scanner
assert_eq "build failure: non-zero exit" "1" "$(deploy)"
assert_eq "build failure: says untouched" "yes" "$(has "BUILD FAILED" "$tmp/out")"
assert_eq "build failure: nothing restarted" "0" "$(calls_matching 'compose .* up ')"
assert_eq "build failure: app image name is back on the old image" "sha256:old" "$(tagged ghcr.io_x_career-os-app_latest)"
assert_eq "build failure: the CI lock is released" "yes" "$(lock_gone)"

# 5b. the second rollback tag cannot be made: the run stops before the build (set -e in main)
reset_state
FAKE_TAG_FAIL=career-os-drill-app:rollback
assert_eq "tag failure: non-zero exit" "1" "$(deploy --slug tagfail)"
assert_eq "tag failure: no build" "0" "$(calls_matching 'build')"
assert_eq "tag failure: nothing restarted" "0" "$(calls_matching 'compose .* up ')"
assert_eq "tag failure: the CI lock is released" "yes" "$(lock_gone)"
assert_eq "tag failure: final line is the exit status" "deploy.sh exit 1" "$(tail -n 1 "$tmp/out")"

# 5c. the rollback's retag fails: ROLLBACK FAILED names the image, the restore hint, non-zero
reset_state
FAKE_BAD_IDS="sha256:new"
FAKE_TAG_FAIL=ghcr.io/x/career-os-app:latest
assert_eq "rollback retag failure: non-zero exit" "1" "$(deploy --slug retag)"
assert_eq "rollback retag failure: names the image it could not retag" "yes" "$(has "ROLLBACK FAILED: could not retag ghcr.io/x/career-os-app:latest" "$tmp/out")"
assert_eq "rollback retag failure: prints the restore hint" "yes" "$(has "cp /b/" "$tmp/out")"
assert_eq "rollback retag failure: no rollback up was attempted" "1" "$(calls_matching 'compose .* up ')"
assert_eq "rollback retag failure: the CI lock is released" "yes" "$(lock_gone)"
assert_eq "rollback retag failure: final line is the exit status" "deploy.sh exit 1" "$(tail -n 1 "$tmp/out")"

# 5d. the build fails and the compose names cannot be put back: BUILD FAILED, then the
# retag failure is reported with the restore hint, non-zero, nothing restarted, lock released
reset_state
FAKE_BUILD_FAIL=scanner
FAKE_TAG_FAIL=ghcr.io/x/career-os-scanner:latest
assert_eq "build failure, retag fails: non-zero exit" "1" "$(deploy --slug bfretag)"
assert_eq "build failure, retag fails: says the build failed" "yes" "$(has "BUILD FAILED" "$tmp/out")"
assert_eq "build failure, retag fails: names the image it could not retag" "yes" "$(has "ROLLBACK FAILED: could not retag ghcr.io/x/career-os-scanner:latest" "$tmp/out")"
assert_eq "build failure, retag fails: prints the restore hint" "yes" "$(has "cp /b/" "$tmp/out")"
assert_eq "build failure, retag fails: nothing restarted" "0" "$(calls_matching 'compose .* up ')"
assert_eq "build failure, retag fails: the CI lock is released" "yes" "$(lock_gone)"
assert_eq "build failure, retag fails: final line is the exit status" "deploy.sh exit 1" "$(tail -n 1 "$tmp/out")"

# 6. a failed backup stops before any tag or build
reset_state
DEPLOY_BACKUP_CMD='echo no space left; exit 1'
assert_eq "backup failure: non-zero exit" "1" "$(deploy)"
assert_eq "backup failure: says so" "yes" "$(has "backup failed" "$tmp/out")"
assert_eq "backup failure: no build" "0" "$(calls_matching 'build')"
assert_eq "backup failure: no rollback tags" "none" "$(tagged career-os-drill-app_rollback)"
reset_state
DEPLOY_BACKUP_CMD='echo "backup ok: /nonexistent/x.db (0 bytes, 1 jobs)"'
assert_eq "backup file missing: non-zero exit" "1" "$(deploy)"
assert_eq "backup file missing: no build" "0" "$(calls_matching 'build')"

# 7. checkout checks
reset_state
echo x >"$work/dirty.txt"
assert_eq "dirty tree: refused" "1" "$(deploy)"
assert_eq "dirty tree: says why" "yes" "$(has "uncommitted" "$tmp/out")"
assert_eq "dirty tree: backup never ran" "no" "$([ -f "$FAKE_STATE/backup-ran" ] && echo yes || echo no)"
assert_eq "dirty tree: no build" "0" "$(calls_matching 'build')"
assert_eq "dirty tree: --no-pull-check deploys anyway" "0" "$(deploy --no-pull-check)"
rm "$work/dirty.txt"

reset_state
git -C "$work" checkout -q -b feature
assert_eq "not on main: refused" "1" "$(deploy)"
assert_eq "not on main: says why" "yes" "$(has "not main" "$tmp/out")"
assert_eq "not on main: no build" "0" "$(calls_matching 'build')"
git -C "$work" checkout -q main

reset_state
git -C "$work" commit -q --allow-empty -m local-only
assert_eq "ahead of origin: refused" "1" "$(deploy)"
assert_eq "ahead of origin: says why" "yes" "$(has "not on origin/main" "$tmp/out")"
git -C "$work" reset -q --hard origin/main

reset_state
git clone -q "$tmp/origin.git" "$tmp/other" 2>/dev/null
(cd "$tmp/other" && git config user.email a@example.com && git config user.name t && git commit -q --allow-empty -m upstream && git push -q origin main) >/dev/null 2>&1
assert_eq "behind origin: fast-forwards and deploys" "0" "$(deploy)"
assert_eq "behind origin: says it fast-forwarded" "yes" "$(has "fast-forwarding" "$tmp/out")"
assert_eq "behind origin: checkout now matches origin/main" "$(git -C "$work" rev-parse origin/main)" "$(git -C "$work" rev-parse HEAD)"

# 7b. the update changes scripts/deploy.sh: the run re-executes the new script once,
# before the lock, backup, build and up, and keeps its arguments
reset_state
push_upstream up-reexec scripts/deploy.sh "# upstream change"
# shellcheck disable=SC2016
DEPLOY_BACKUP_CMD='echo "${DEPLOY_REEXECED:-0}" >>"$FAKE_STATE/backups"; echo "backup ok: $FAKE_STATE/backup.db (0 bytes, 1 jobs)"'
assert_eq "self-update: exit 0" "0" "$(deploy --slug reexec1)"
assert_eq "self-update: re-executed exactly once" "1" "$(grep -c 're-executing' "$tmp/out")"
assert_eq "self-update: the re-execution line comes before the deploy" "yes" "$([ "$(line_of re-executing "$tmp/out")" -lt "$(line_of 'deploying git' "$tmp/out")" ] && echo yes || echo no)"
assert_eq "self-update: the backup ran once" "1" "$(wc -l <"$FAKE_STATE/backups" | tr -d ' ')"
assert_eq "self-update: the backup ran in the re-executed process, DEPLOY_REEXECED is the new commit" "$(git -C "$work" rev-parse HEAD)" "$(cat "$FAKE_STATE/backups")"
assert_eq "self-update: one build (no build before the re-exec)" "1" "$(calls_matching 'build app scanner')"
assert_eq "self-update: one forward up" "1" "$(calls_matching 'up -d --no-deps --force-recreate app scanner')"
assert_eq "self-update: docker tag ran 4 times (2 per service, once; none before the re-exec)" "4" "$(calls_matching 'docker tag')"
assert_eq "self-update: the arguments were kept (--slug reexec1, --project)" "sha256:old" "$(tagged career-os-drill-scanner_rollback-pre-reexec1)"
assert_eq "self-update: one exit line (the first process did not run its EXIT trap)" "1" "$(grep -c 'deploy.sh exit' "$tmp/out")"
assert_eq "self-update: the new containers run" "sha256:new sha256:new" "$(running app) $(running scanner)"
assert_eq "self-update: the CI lock is released" "yes" "$(lock_gone)"

# 7c. same, on the live project with no arguments (the usual call)
reset_state
push_upstream up-zero scripts/deploy.sh "# upstream change 2"
assert_eq "self-update, no arguments: live project exit 0" "0" "$(deploy_live)"
assert_eq "self-update, no arguments: re-executed exactly once" "1" "$(grep -c 're-executing' "$tmp/out")"
assert_eq "self-update, no arguments: the live rollback tag is the old image" "sha256:old" "$(tagged career-os-app_rollback)"
assert_eq "self-update, no arguments: the CI lock is released" "yes" "$(lock_gone)"

# 7d. HEAD moves but scripts/deploy.sh does not: no re-exec
reset_state
push_upstream up-plain NOTES.txt "an unrelated note"
assert_eq "other file changed: exit 0" "0" "$(deploy)"
assert_eq "other file changed: it fast-forwarded" "yes" "$(has "fast-forwarding" "$tmp/out")"
assert_eq "other file changed: no re-exec" "0" "$(grep -c 're-executing' "$tmp/out")"
assert_eq "other file changed: one exit line" "1" "$(grep -c 'deploy.sh exit' "$tmp/out")"

# 7e. only a library the deploy sources changes: the run re-execs too
reset_state
push_upstream up-lib scripts/lib/docker-env.sh "# upstream library change"
assert_eq "library change: exit 0" "0" "$(deploy --slug libre)"
assert_eq "library change: re-executed exactly once" "1" "$(grep -c 're-executing' "$tmp/out")"
assert_eq "library change: the re-execution line comes before the deploy" "yes" "$([ "$(line_of re-executing "$tmp/out")" -lt "$(line_of 'deploying git' "$tmp/out")" ] && echo yes || echo no)"
assert_eq "library change: one build" "1" "$(calls_matching 'build app scanner')"
assert_eq "library change: the new containers run" "sha256:new sha256:new" "$(running app) $(running scanner)"
assert_eq "library change: the CI lock is released" "yes" "$(lock_gone)"

# 7f. a stale DEPLOY_REEXECED (not the commit this update moved to) does not suppress the re-exec
reset_state
push_upstream up-stale scripts/deploy.sh "# upstream change 3"
export DEPLOY_REEXECED=0000000000000000000000000000000000000000
assert_eq "stale guard: exit 0" "0" "$(deploy --slug stale2)"
unset DEPLOY_REEXECED
assert_eq "stale guard: re-executed exactly once" "1" "$(grep -c 're-executing' "$tmp/out")"
assert_eq "stale guard: one build (the re-executed run only)" "1" "$(calls_matching 'build app scanner')"

# 8. arguments
reset_state
assert_eq "one service: exit 0" "0" "$(deploy --services app)"
assert_eq "one service: only app is built" "1" "$(calls_matching 'build app$')"
assert_eq "bad slug is a usage error" "2" "$(deploy --slug 'a b')"
assert_eq "unknown argument is a usage error" "2" "$(deploy --nope)"
assert_eq "--help prints the usage and exits 0" "0" "$(deploy --help)"
assert_eq "--help says not to run it under queue.sh" "yes" "$(has "do NOT run it under scripts/queue.sh" "$tmp/out")"

# 9. a first deploy: no earlier container, the new image fails to start
reset_state
rm "$FAKE_STATE/running/app" "$FAKE_STATE/running/scanner"
FAKE_UP_FAIL=1
assert_eq "first deploy failure: non-zero exit" "1" "$(deploy)"
assert_eq "first deploy failure: says there is no earlier image" "yes" "$(has "no earlier image" "$tmp/out")"
assert_eq "first deploy failure: no rollback tag was made" "none" "$(tagged career-os-drill-app_rollback)"
assert_eq "first deploy failure: the CI lock is released" "yes" "$(lock_gone)"

# 10. an exited container still gives its image a rollback tag (ps -a)
reset_state
FAKE_EXITED_IDS="sha256:old"
assert_eq "exited container: deploy exits 0" "0" "$(deploy --services app)"
assert_eq "exited container: its image was tagged as the rollback" "sha256:old" "$(tagged career-os-drill-app_rollback)"

# 11. the lock is held for the whole deploy, backup included, and a held lock is not stolen
reset_state
mkdir -p "$CAREER_OS_CI_LOCK"
sleep 30 &
holder=$!
echo "$holder" >"$CAREER_OS_CI_LOCK/pid"
(cd "$work" && CAREER_OS_LOCK_MAX_WAIT=2 PATH="$fakebin:$PATH" bash scripts/deploy.sh --project career-os-drill >"$tmp/out" 2>&1; echo $? >"$tmp/code")
assert_eq "held lock: gives up with a non-zero exit" "1" "$(cat "$tmp/code")"
assert_eq "held lock: nothing was backed up or built" "no" "$([ -f "$FAKE_STATE/backup-ran" ] && echo yes || echo no)"
assert_eq "held lock: the other holder's lock is still there" "$holder" "$(cat "$CAREER_OS_CI_LOCK/pid" 2>/dev/null)"
kill "$holder" 2>/dev/null
wait "$holder" 2>/dev/null
rm -rf "$CAREER_OS_CI_LOCK"
reset_state
# shellcheck disable=SC2016
DEPLOY_BACKUP_CMD='test -d "$CAREER_OS_CI_LOCK" && touch "$FAKE_STATE/lock-held-at-backup"; echo "backup ok: $FAKE_STATE/backup.db (0 bytes, 1 jobs)"'
assert_eq "lock: taken before the backup" "0" "$(deploy)"
assert_eq "lock: held when the backup ran" "yes" "$([ -f "$FAKE_STATE/lock-held-at-backup" ] && echo yes || echo no)"

# 12. SIGTERM after the restart, before the check finishes: warn, release the lock, no rollback
reset_state
FAKE_STARTING_IDS="sha256:new"
DEPLOY_WAIT_SECS=60
# Decoy: a deploy.sh drill of ANOTHER run, with the same command line. Only this run's
# deploy may get the SIGTERM below; the decoy must still be alive afterwards.
bash -c 'sleep 120; :' scripts/deploy.sh --project career-os-drill &
decoy=$!
# exec makes the subshell become the deploy, so $runner is this deploy's own pid. The
# signal goes to that pid only. A name match (pkill -f) would also hit any other run's
# deploy.sh on this machine, and it did: a gate's deploy exited 143 that way.
(cd "$work" && PATH="$fakebin:$PATH" exec bash scripts/deploy.sh --project career-os-drill >"$tmp/out" 2>&1) &
runner=$!
for _ in $(seq 1 40); do grep -q 'readyz\|up -d' "$FAKE_STATE/calls" 2>/dev/null && grep -q 'compose.* up ' "$FAKE_STATE/calls" && break; sleep 0.25; done
sleep 1.5
kill -TERM "$runner" 2>/dev/null || true
wait "$runner"
echo $? >"$tmp/code"
assert_eq "SIGTERM: exits 143" "143" "$(cat "$tmp/code")"
assert_eq "SIGTERM: warns the new containers are unverified" "yes" "$(has "NOT verified" "$tmp/out")"
assert_eq "SIGTERM: shows the retag command" "yes" "$(has "docker tag career-os-drill-app:rollback ghcr.io/x/career-os-app:latest" "$tmp/out")"
assert_eq "SIGTERM: shows the up command" "yes" "$(has "up -d --no-deps --force-recreate" "$tmp/out")"
assert_eq "SIGTERM: no automatic rollback (new image still runs)" "sha256:new" "$(running app)"
assert_eq "SIGTERM: the CI lock is released" "yes" "$(lock_gone)"
assert_eq "SIGTERM: a deploy.sh drill outside this run survives (decoy alive)" "yes" "$(kill -0 "$decoy" 2>/dev/null && echo yes || echo no)"
kill "$decoy" 2>/dev/null
wait "$decoy" 2>/dev/null

exit "$fail"
