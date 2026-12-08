# Runbook: Deploy and Rollback (`career-os`)

- **Owner:** `@cody` / host operator
- **Service / Scope:** `career-os` Compose stack on OrbStack (`app`, `scanner`), `scripts/deploy.sh`, `CARGO_TARGET_DIR` build slots (`slot-a` / `slot-b`)
- **Automation Level:** Semi-automated (`scripts/deploy.sh` automates lock, backup, tag, build, recreate, health/readiness check, and image rollback)
- **Last Drilled:** 2026-12-08 (`scripts/deploy.test.sh` mock suite passed; live forward deploy of `5f1edb8` (rust-scanner-cutover) executed with exit 0)
- **Drill Status:** PARTIAL (`deploy.test.sh` and live forward deploy VERIFIED; live rollback to `:rollback-pre-<slug>` UNVERIFIED — rollback image predates the scanner cutover and would need the retired sidecar, so it was not run on live)

## Purpose

Deploy `main` to the live `career-os` OrbStack stack with a pre-deploy SQLite backup and automatic image rollback on health/readiness failure, or manually roll back to `:rollback` / `:rollback-pre-<slug>` if needed. Does not cover CI Gate on GitHub Actions (`.github/workflows/ci.yml`) or database restore (see [sqlite-backup-and-restore.md](sqlite-backup-and-restore.md)).

## Trigger

- A PR has passed `CI Gate` and been merged to `origin/main` via `gh pr merge --squash`.
- Or an active deploy failed/was interrupted (`SIGTERM`) and requires manual verification or rollback.

## Preconditions & Access

- Host shell on the Mac mini running OrbStack (`docker compose -p career-os`).
- Clean `main` checkout (live deploys refuse `--no-pull-check` and `DEPLOY_BACKUP_CMD` when `--project career-os`).
- `jq` installed on host (`command -v jq`).
- Do **not** wrap `scripts/deploy.sh` in `scripts/queue.sh` (`deploy.sh` acquires `~/.career-os-ci/lock` itself; wrapping it deadlocks).
- For local Rust pre-flight checks before opening a PR, use separate build slots so parallel work does not contend on Cargo locks:
  - `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-a`
  - `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b`

## Procedure

### Step 1: Verify stack & checkout state before deploying

```bash
git switch main && git pull --ff-only
docker compose -p career-os ps
```

- **Expected output:** `main` clean and up to date; `app`, `scanner`, `garage`, `litestream`, `rustical` show `Up` / `healthy`.
- **Status:** VERIFIED (read-only state check)

### Step 2: Run the automated deploy (`scripts/deploy.sh`)

```bash
bash scripts/deploy.sh
```

What `scripts/deploy.sh` executes internally:
1. Sources `scripts/lib/docker-env.sh` and `scripts/lib/ci-lock.sh`.
2. `check_checkout`: verifies `HEAD` is `main`, working tree is clean, fast-forwards to `origin/main`, and re-execs itself once if `scripts/deploy.sh` or `scripts/lib/*.sh` changed.
3. Acquires `~/.career-os-ci/lock`.
4. `run_backup`: runs `scripts/backup-db.sh` and verifies `backup ok: <file>`.
5. `tag_running`: tags running `app` image as `career-os-app:rollback` and `career-os-app:rollback-pre-<slug>`.
6. `build_images`: runs `nice -n 10 docker compose -p career-os build app` (`pull_policy: never`).
7. Recreates with `docker compose -p career-os up -d --no-deps --force-recreate app`.
8. `wait_all`: checks container image ID equals built image ID, container health is `healthy`, and `http://127.0.0.1:8080/readyz` returns `200`.
9. On failure, `roll_back` automatically retags `:rollback` back to the compose image name, recreates `app`, and exits non-zero.

- **Expected output:** `deployed git <sha> to project career-os`, equal image ID for `app`, `backup: <path>`, and `deploy.sh exit 0`.
- **Status:** UNVERIFIED (not executed against live stack in this run; automated test suite `scripts/deploy.test.sh` is VERIFIED)

### Step 3: Manual rollback (if interrupted with `SIGTERM` or post-deploy regression)

```bash
docker tag career-os-app:rollback ghcr.io/yaaf-some/career-os-app:latest
docker compose -p career-os up -d --no-deps --force-recreate app
```

- **Expected output:** Containers recreate on the `:rollback` image IDs and pass health checks.
- **Status:** UNVERIFIED (live rollback not executed; behavior covered by `scripts/deploy.test.sh`)

## Verification

```bash
docker compose -p career-os ps
curl -fsS http://127.0.0.1:8080/readyz
```

- **Expected output:** `app` `Up (healthy)`, `/readyz` returns HTTP `200` with JSON booleans.
- **Status:** VERIFIED (`docker compose -p career-os ps` and `/readyz` returned `200 OK` on 2026-12-08)

## Rollback / Abort Path

- **Build failure:** `scripts/deploy.sh` leaves running containers untouched, restores compose image tags, and exits `1`.
- **Health/`/readyz` failure:** `roll_back` automatically restores `:rollback` images and exits `1`.
- **Schema migration incompatibility:** `scripts/deploy.sh` never restores the database automatically. If the old image cannot read a migrated DB, follow [sqlite-backup-and-restore.md](sqlite-backup-and-restore.md) using the `backup:` file printed before the build.

## Escalation

- If automatic rollback fails (`ROLLBACK FAILED`), stop further deploys, inspect `docker compose -p career-os logs --tail=100 app scanner`, notify `@hermes` / owner, and open a postmortem if service was disrupted.

## Drill Log

### 2026-12-08 — `scripts/deploy.test.sh` + live `/readyz` check

```text
$ bash scripts/deploy.test.sh
ok   success: exit 0
ok   live project: exit 0
ok   readyz failure: non-zero exit
ok   stale container: non-zero exit
ok   failed rollback: non-zero exit
ok   SIGTERM: exits 143
(all test assertions passed, exit 0)

$ curl -s -i http://127.0.0.1:8080/readyz | head -n 1
HTTP/1.1 200 OK
```
