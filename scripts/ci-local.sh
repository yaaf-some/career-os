#!/usr/bin/env bash
# The CI gate, run on this Mac (EVO-30). Same checks as the old GitHub CI, only
# for the stacks a change touches. Fails fast on the first red step.
#
#   scripts/ci-local.sh --pr 123          # check a PR head, post `local-ci/gate`
#   scripts/ci-local.sh --here            # check this checkout against origin/main, post nothing
#   scripts/ci-local.sh --pr 123 --no-status
#
# Politeness (the live app and Ollama run on this machine): one gate at a time
# (lock), low priority, two cargo jobs. Logs: ~/Library/Logs/career-os-ci/.
set -uo pipefail
# Sourcing this file (for tests) defines functions and runs nothing.

STATUS_CONTEXT="${CI_STATUS_CONTEXT:-local-ci/gate}"
CI_DIR="${CAREER_OS_CI_DIR:-$HOME/Code/career-os-ci}"
LOG_DIR="${CAREER_OS_CI_LOG_DIR:-$HOME/Library/Logs/career-os-ci}"
LOCK_DIR="${CAREER_OS_CI_LOCK:-$HOME/.career-os-ci/lock}"
BASE_REF="${CI_BASE_REF:-origin/main}"
HADOLINT_IMAGE='hadolint/hadolint:v2.15.1@sha256:32dac94127fd60b7b7e3fbfc65e1383b9b5e25c9bfd7b8536de7a539fe68a12d'

# ---------------------------------------------------------------- selection --
# Reads changed paths on stdin, prints the stacks to check (one per line).
# Mirrors the `changes` job of the retired .github/workflows/ci.yml.
select_stacks() {
  local rust=0 web=0 scanner=0 bridge=0 app=0 scan_img=0 third=0 workflows=0 scripts=0 any=0 path
  while IFS= read -r path; do
    [ -z "$path" ] && continue
    any=1
    case "$path" in
      Cargo.toml | Cargo.lock | crates/*) rust=1 ;;
    esac
    case "$path" in
      Cargo.toml | Cargo.lock | crates/ai-bridge/* | deploy/*) bridge=1 ;;
    esac
    case "$path" in web/*) web=1 ;; esac
    case "$path" in scanner/*) scanner=1 ;; esac
    case "$path" in Dockerfile | .dockerignore | docker-compose.yml) app=1 ;; esac
    case "$path" in scanner.Dockerfile | .dockerignore | docker-compose.yml) scan_img=1 ;; esac
    case "$path" in docker-compose.yml | deploy/trivy/*) third=1 ;; esac
    case "$path" in .github/*) workflows=1 ;; esac
    case "$path" in scripts/*) scripts=1 ;; esac
  done
  # The app image is built from the Rust and web sources too.
  [ "$rust" = 1 ] || [ "$web" = 1 ] && app=1
  [ "$scanner" = 1 ] && scan_img=1
  echo security
  [ "$any" = 1 ] || return 0
  [ "$workflows" = 1 ] && echo workflows
  [ "$scripts" = 1 ] && echo scripts
  [ "$rust" = 1 ] && echo rust
  [ "$web" = 1 ] && echo web
  [ "$scanner" = 1 ] && echo scanner
  [ "$bridge" = 1 ] && echo ai-bridge
  [ "$app" = 1 ] && echo docker-app
  [ "$scan_img" = 1 ] && echo docker-scanner
  [ "$third" = 1 ] && echo docker-thirdparty
  return 0
}

# One line, at most 140 characters (the GitHub status description limit).
describe() {
  local text="$1"
  if [ "${#text}" -gt 140 ]; then text="${text:0:137}..."; fi
  printf '%s' "$text"
}

# ------------------------------------------------------------------- status --
REPO=""
HEAD_SHA=""
POST_STATUS=1

post_status() { # state description
  [ "$POST_STATUS" = 1 ] || return 0
  gh api -X POST "repos/$REPO/statuses/$HEAD_SHA" \
    -f state="$1" -f context="$STATUS_CONTEXT" -f description="$(describe "$2")" >/dev/null 2>&1 \
    || echo "warning: could not post status '$1'" >&2
}

# --------------------------------------------------------------------- steps --
LOG=""
STEP_NAMES=()
CURRENT_STEP=""
START_EPOCH=$(date +%s)

run_step() { # name command...
  local name="$1"
  shift
  CURRENT_STEP="$name"
  echo "==> $name" | tee -a "$LOG"
  if "$@" >>"$LOG" 2>&1; then
    STEP_NAMES+=("$name")
    return 0
  fi
  echo "FAILED: $name (log: $LOG)" | tee -a "$LOG" >&2
  tail -n 25 "$LOG" >&2
  return 1
}

export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$HOME/Library/Caches/career-os-target/ci}"
export PATH="/opt/homebrew/opt/rustup/bin:/opt/homebrew/bin:$PATH"
# shellcheck disable=SC1091
source "$(dirname "${BASH_SOURCE[0]:-$0}")/lib/docker-env.sh"

# The scanners come from the checkout that started the gate (main), never from
# the PR under test, so a PR cannot weaken the checks that judge it.
SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"

check_security() {
  local range="$BASE_REF..HEAD"
  gitleaks git --config "$SELF_DIR/../.gitleaks.toml" --log-opts="$range" --no-banner --redact . || return 1
  "$SELF_DIR/pii-scan.sh" "$BASE_REF" || return 1
}

check_workflows() {
  [ -d .github/workflows ] || return 0
  ls .github/workflows/*.yml >/dev/null 2>&1 || return 0
  actionlint && zizmor --offline .github/workflows
}

check_scripts() {
  local f
  for f in scripts/*.sh; do bash -n "$f" || return 1; done
  [ -x scripts/ci-local.test.sh ] && scripts/ci-local.test.sh
}

check_rust() {
  cargo fmt --check || return 1
  cargo clippy --all-targets -- -D warnings || return 1
  cargo test || return 1
  cargo run --bin career-os-api -- --export-openapi /tmp/career-os-ci-openapi.json || return 1
  python3 -m json.tool /tmp/career-os-ci-openapi.json >/dev/null || return 1
  cargo audit || return 1
}

check_web() {
  (cd web && npm ci --no-audit --no-fund && npm run typecheck && npm test && npm run build)
}

check_scanner() {
  (cd scanner && npm ci --no-audit --no-fund && npm test)
}

check_ai_bridge() {
  cargo build --release -p career-os-ai-bridge --locked || return 1
  cargo test -p career-os-ai-bridge --locked || return 1
  plutil -lint deploy/launchd/*.plist.example
}

trivy_scan() { # image-ref [ignorefile]
  local args=(image --quiet --scanners vuln --severity CRITICAL,HIGH --ignore-unfixed --exit-code 1)
  [ -n "${2:-}" ] && args+=(--ignorefile "$2")
  trivy "${args[@]}" "$1"
}

smoke_container() { # name image user-uid check-cmd...
  local name="$1" image="$2" uid="$3"
  shift 3
  docker rm -f "$name" >/dev/null 2>&1
  docker run -d --name "$name" --read-only --tmpfs /tmp --cap-drop ALL \
    --security-opt no-new-privileges:true "$@" "$image" >/dev/null || return 1
  local ok=1 i
  for i in $(seq 1 30); do
    if [ "$name" = app-smoke ]; then
      docker exec "$name" /app/career-os-api --healthcheck >/dev/null 2>&1 && { ok=0; break; }
    else
      docker exec "$name" node -e "fetch('http://127.0.0.1:8081/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1 && { ok=0; break; }
    fi
    [ "$(docker inspect -f '{{.State.Running}}' "$name")" = true ] || break
    sleep 1
  done
  docker logs "$name" 2>&1 | tail -n 20
  [ "$(docker inspect -f '{{.Config.User}}' "$name")" = "$uid:$uid" ] || { docker rm -f "$name" >/dev/null; return 1; }
  if [ "$ok" != 0 ]; then docker rm -f "$name" >/dev/null; echo "$name never became healthy"; return 1; fi
  docker stop "$name" >/dev/null
  local code
  code="$(docker inspect -f '{{.State.ExitCode}}' "$name")"
  docker rm -f "$name" >/dev/null
  [ "$code" = 0 ] || { echo "$name did not exit cleanly on SIGTERM"; return 1; }
}

check_docker_app() {
  docker run --rm -i "$HADOLINT_IMAGE" <Dockerfile || return 1
  docker build -f Dockerfile -t career-os-app:ci . || return 1
  docker image ls career-os-app:ci --format 'App image size: {{.Size}}'
  smoke_container app-smoke career-os-app:ci 65532 -e AI_DEMO_MODE=true \
    -e ALLOWED_TAILSCALE_USER=ci-smoke@household.invalid || return 1
  trivy_scan career-os-app:ci
}

check_docker_scanner() {
  docker run --rm -i "$HADOLINT_IMAGE" <scanner.Dockerfile || return 1
  docker build -f scanner.Dockerfile -t career-os-scanner:ci . || return 1
  docker image ls career-os-scanner:ci --format 'Scanner image size: {{.Size}}'
  smoke_container scanner-smoke career-os-scanner:ci 10001 || return 1
  trivy_scan career-os-scanner:ci
}

check_docker_thirdparty() {
  local garage litestream radicale
  garage=$(sed -n 's|^ *image: *\(dxflrs/garage:[^ ]*@sha256:[0-9a-f]*\)$|\1|p' docker-compose.yml)
  litestream=$(sed -n 's|^ *image: *\(litestream/litestream:[^ ]*@sha256:[0-9a-f]*\)$|\1|p' docker-compose.yml)
  radicale=$(sed -n 's|^ *image: *\(ghcr\.io/kozea/radicale:[^ ]*@sha256:[0-9a-f]*\)$|\1|p' docker-compose.yml)
  if [ -z "$garage" ] || [ -z "$litestream" ] || [ -z "$radicale" ]; then
    echo "Garage, Litestream or Radicale image is missing or not pinned by digest"
    return 1
  fi
  trivy_scan "$garage" || return 1
  trivy_scan "$litestream" deploy/trivy/litestream.trivyignore || return 1
  trivy_scan "$radicale" deploy/trivy/radicale.trivyignore
}

# --------------------------------------------------------------------- locks --
acquire_lock() {
  mkdir -p "$(dirname "$LOCK_DIR")"
  local waited=0
  while ! mkdir "$LOCK_DIR" 2>/dev/null; do
    local pid
    pid="$(cat "$LOCK_DIR/pid" 2>/dev/null || true)"
    if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
      rm -rf "$LOCK_DIR" # the holder died
      continue
    fi
    [ "$waited" -ge 3600 ] && { echo "gave up waiting for another gate" >&2; return 1; }
    sleep 5
    waited=$((waited + 5))
  done
  echo $$ >"$LOCK_DIR/pid"
}

release_lock() { rm -rf "$LOCK_DIR"; }

# ---------------------------------------------------------------------- main --
usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; }

main() {
  local pr="" here=0
  local -a original_args=("$@")
  while [ $# -gt 0 ]; do
    case "$1" in
      --pr) pr="${2:?}"; shift ;;
      --here) here=1; POST_STATUS=0 ;;
      --no-status) POST_STATUS=0 ;;
      -h | --help) usage; exit 0 ;;
      *) echo "unknown argument: $1" >&2; usage >&2; exit 2 ;;
    esac
    shift
  done
  [ -n "$pr" ] || [ "$here" = 1 ] || { usage >&2; exit 2; }

  if [ "${CI_NICE_DONE:-}" != 1 ]; then
    CI_NICE_DONE=1 exec nice -n 15 "$0" "${original_args[@]}"
  fi

  mkdir -p "$LOG_DIR"
  career_os_docker_env
  REPO="$(gh repo view --json nameWithOwner --jq .nameWithOwner)" || exit 2
  acquire_lock || exit 2
  trap release_lock EXIT

  local workdir
  if [ "$here" = 1 ]; then
    workdir="$PWD"
    HEAD_SHA="$(git rev-parse HEAD)"
    git fetch -q origin main 2>/dev/null
  else
    if [ ! -d "$CI_DIR/.git" ] && [ ! -f "$CI_DIR/.git" ]; then
      git worktree add --detach "$CI_DIR" origin/main >/dev/null 2>&1 \
        || { echo "cannot create worktree $CI_DIR" >&2; exit 2; }
    fi
    workdir="$CI_DIR"
    git -C "$workdir" fetch -q origin main || { echo "cannot fetch main" >&2; exit 2; }
    local expected="" tries=0
    expected="$(gh pr view "$pr" --json headRefOid --jq .headRefOid 2>/dev/null)"
    while :; do
      git -C "$workdir" fetch -q -f origin "pull/$pr/head:refs/ci/pr-$pr" || { echo "cannot fetch PR $pr" >&2; exit 2; }
      HEAD_SHA="$(git -C "$workdir" rev-parse "refs/ci/pr-$pr")"
      [ -z "$expected" ] || [ "$HEAD_SHA" = "$expected" ] || [ "$tries" -ge 12 ] && break
      tries=$((tries + 1))
      sleep 5
    done
    git -C "$workdir" checkout -q --detach "$HEAD_SHA" && git -C "$workdir" clean -fdq -e node_modules -e target
  fi
  cd "$workdir" || exit 2

  LOG="$LOG_DIR/${pr:-here}-${HEAD_SHA:0:10}.log"
  : >"$LOG"
  local stacks
  stacks="$(git diff --name-only "$BASE_REF...HEAD" | select_stacks | tr '\n' ' ')"
  echo "gate for ${HEAD_SHA:0:10}: ${stacks:-nothing}" | tee -a "$LOG"
  post_status pending "Running: ${stacks:-nothing}"

  local failed=""
  local stack
  for stack in $stacks; do
    local fn="check_${stack//-/_}"
    if ! run_step "$stack" "$fn"; then
      failed="$stack"
      break
    fi
  done

  local minutes=$((($(date +%s) - START_EPOCH + 30) / 60))
  if [ -n "$failed" ]; then
    post_status failure "Failed at $failed after ${minutes}m (log: ${LOG/#$HOME/~})"
    exit 1
  fi
  post_status success "Passed: ${stacks}in ${minutes}m"
  echo "gate passed: ${stacks}(${minutes}m)" | tee -a "$LOG"
}

if [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then
  main "$@"
fi
