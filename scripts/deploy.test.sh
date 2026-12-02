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
trap 'rm -rf "$tmp"' EXIT
fakebin="$tmp/bin"
mkdir -p "$fakebin"
export CAREER_OS_CI_HOME="$tmp/ci-home" CAREER_OS_CI_LOCK="$tmp/lock" CAREER_OS_LOCK_POLL=1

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
  tag) resolve "$2" >"$S/tags/$(key "$3")" ;;
  inspect)
    cid="${4:-}"
    svc="${cid#cid-}"
    id="$(cat "$S/running/$svc" 2>/dev/null)"
    case "$3" in
      '{{.Image}}') echo "$id" ;;
      *) case " $FAKE_UNHEALTHY_IDS " in *" $id "*) echo "running unhealthy" ;; *) echo "running healthy" ;; esac ;;
    esac
    ;;
  image) echo "2026-12-02T00:00:00Z" ;;
  compose)
    shift 3 # compose -p NAME
    sub="$1"
    shift
    case "$sub" in
      config) cat "$S/config.json" ;;
      ps) svc="${*: -1}"; [ -f "$S/running/$svc" ] && echo "cid-$svc" ;;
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
(
  cd "$tmp/work" && git config user.email a@example.com && git config user.name t
  git checkout -q -b main && git add . && git commit -q -m base && git push -q origin main
) >/dev/null 2>&1
work="$tmp/work"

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
  export FAKE_BAD_IDS="" FAKE_UNHEALTHY_IDS="" FAKE_BUILD_FAIL="" FAKE_UP_FAIL=""
  # The command runs in deploy.sh's shell, where FAKE_STATE is set: keep it unexpanded.
  # shellcheck disable=SC2016
  export DEPLOY_BACKUP_CMD='touch "$FAKE_STATE/backup-ran"; echo "backup ok: $FAKE_STATE/backup.db (0 bytes, 1 jobs)"'
  export DEPLOY_WAIT_SECS=1 DEPLOY_POLL_SECS=1
}
deploy() { # args -> exit code; output in $tmp/out
  (cd "$work" && PATH="$fakebin:$PATH" bash scripts/deploy.sh "$@" >"$tmp/out" 2>&1; echo $?)
}
has() { grep -q -- "$1" "$2" && echo yes || echo no; }
running() { cat "$FAKE_STATE/running/$1"; }
tagged() { cat "$FAKE_STATE/tags/$1" 2>/dev/null || echo none; }
calls_matching() { grep -c -- "$1" "$FAKE_STATE/calls" || true; }

# 1. success
reset_state
assert_eq "success: exit 0" "0" "$(deploy --slug t1)"
assert_eq "success: new image is running" "sha256:new sha256:new" "$(running app) $(running scanner)"
assert_eq "success: :rollback is the old image" "sha256:old" "$(tagged career-os-app_rollback)"
assert_eq "success: :rollback-pre-slug is the old image" "sha256:old" "$(tagged career-os-scanner_rollback-pre-t1)"
assert_eq "success: backup ran" "yes" "$([ -f "$FAKE_STATE/backup-ran" ] && echo yes || echo no)"
assert_eq "success: backup path printed" "yes" "$(has "backup file: $FAKE_STATE/backup.db" "$tmp/out")"
assert_eq "success: git sha and image reported" "yes" "$(has "deployed git .* to project career-os" "$tmp/out")"
assert_eq "success: /readyz was probed on the compose port" "1" "$(calls_matching 'curl .*127.0.0.1:18380/readyz')"
assert_eq "success: the build ran" "1" "$(calls_matching 'build app scanner')"

# 2. /readyz fails on the new image: rolled back
reset_state
FAKE_BAD_IDS="sha256:new"
assert_eq "readyz failure: non-zero exit" "1" "$(deploy --slug t2)"
assert_eq "readyz failure: says rolled back" "yes" "$(has "ROLLED BACK" "$tmp/out")"
assert_eq "readyz failure: old image runs again" "sha256:old sha256:old" "$(running app) $(running scanner)"
assert_eq "readyz failure: compose names point at the old image" "sha256:old" "$(tagged ghcr.io_x_career-os-app_latest)"
assert_eq "readyz failure: no database restore was run" "0" "$(calls_matching 'docker run')"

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
assert_eq "failed rollback: names the project volume" "yes" "$(has "career-os_career_os_db" "$tmp/out")"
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

# 6. a failed backup stops before any tag or build
reset_state
DEPLOY_BACKUP_CMD='echo no space left; exit 1'
assert_eq "backup failure: non-zero exit" "1" "$(deploy)"
assert_eq "backup failure: says so" "yes" "$(has "backup failed" "$tmp/out")"
assert_eq "backup failure: no build" "0" "$(calls_matching 'build')"
assert_eq "backup failure: no rollback tags" "none" "$(tagged career-os-app_rollback)"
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

# 8. arguments
reset_state
assert_eq "one service: exit 0" "0" "$(deploy --services app)"
assert_eq "one service: only app is built" "1" "$(calls_matching 'build app$')"
assert_eq "bad slug is a usage error" "2" "$(deploy --slug 'a b')"
assert_eq "unknown argument is a usage error" "2" "$(deploy --nope)"
assert_eq "--help prints the usage and exits 0" "0" "$(deploy --help)"

exit "$fail"
