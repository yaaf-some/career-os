# EVO-30 plan

Three PRs from `main`. Until the new gate is live, PRs still use GitHub CI.

## L1 · Local gate and status (about 450 lines)

- [x] `scripts/ci-local.sh`: argument `--pr N` or `--ref`; fetch PR head into `~/Code/career-os-ci`; path detection copied from `.github/workflows/ci.yml`; runs only the changed stacks (Rust, web, scanner, ai-bridge, containers, docs-only); lock file, `nice`, load check; logs under `~/Library/Logs/career-os-ci/`; posts `local-ci/gate` (`pending` then `success` or `failure`) through `gh api`.
- [x] `scripts/ci-checks/` small functions for each check so the script stays readable (rust, web, scanner, containers, secrets, pii).
- [x] `scripts/pii-scan.sh`: the PII and secret scan from the repo rules (real emails, tailnet names, tokens), also used as a git pre-push hook.
- [x] Remove `# syntax=docker/dockerfile:1` from `Dockerfile` and `scanner.Dockerfile` and confirm the builds.
- [x] Tests: `scripts/ci-local.test.sh` with a fake `gh` and a tiny fixture repo covering path selection, stale-status reset and the failure path.
- Verify: run on three real PRs of different kinds (docs, Rust, container); compare results with the GitHub run on the same SHA.
- Execution notes:
  - Docker pulls hung in background jobs because the macOS keychain credential helper blocks outside a GUI session (this also caused the `docker compose build` timeout on 2026-12-02). `scripts/lib/docker-env.sh` gives Docker a private config with a no-op helper; `deploy.sh` (L3) uses it too.
  - The scanner Dockerfile is `scanner.Dockerfile` at the repo root, not `scanner/Dockerfile`.
  - Added a `scripts` stack (shell syntax check and `scripts/ci-local.test.sh`) so changes to these scripts are gated too.

## L2 · Watcher, merge and protection (about 250 lines)

- [x] `deploy/launchd/com.career-os.ci.plist.example` and `scripts/ci-watch.sh`: poll open PRs every 2 minutes, run the gate for any head SHA without a final status.
- [x] `scripts/merge-pr.sh N` (and `--automerge`): refuses unless `local-ci/gate` is success for the current head SHA, then squash-merges. `scripts/ci-watch.sh` + `scripts/merge-pr.sh --automerge` act on the `automerge` label for green owner non-fork non-draft PRs (spec Goal 4).
- [ ] Owner step (needs approval): protect `main` (require PR and `local-ci/gate`, no force-push, no deletion, include admins) via `gh api`; record the exact call in the PR.
- [x] Tests: merge refused on failure, on a stale SHA, and on a missing status.
- Verify: open a PR with a deliberately failing test, confirm the merge button and `gh pr merge` are blocked; fix it and merge through the script.
- Execution notes:
  - The watcher only runs PRs authored by the repository owner from branches in this repository. A gate builds and tests the PR's code on this Mac, so forks and other authors (Dependabot included) are run by hand with `scripts/ci-local.sh --pr N` after reading the diff.
  - The secret and PII scanners are run from the checkout that started the gate, not from the PR under test, so a PR cannot weaken the checks that judge it.
  - `merge-pr.sh` uses `gh pr merge --match-head-commit`, so a push after the gate cannot slip through.
  - Still to do after merge, each needing owner go-ahead (host and repository settings): install the launchd agent, and protect `main`.

## L3 · Local deploy, workflow removal, docs (about 350 lines)

- [x] `scripts/deploy.sh`: backup (`scripts/backup-db.sh`), build images on OrbStack, tag current as `:rollback`, `docker compose up -d`, wait for `/readyz`, roll back on failure; prints image revisions. (L3a; test: `scripts/deploy.test.sh`, run by the `scripts` stack.)
- [x] `docker-compose.yml`: `image:` names stay, `pull_policy: never` for `app` and `scanner` (touches compose: owner review; owner approved 2026-12-02).
- [x] Delete `.github/workflows/ci.yml`, `release-images.yml`, `auto-merge.yml`; keep `.github/dependabot.yml`.
- [x] Docs: AGENTS.md, README, `docs/trust.md`, `docs/architecture.md`, `CONTRIBUTING.md`, `deploy/trivy/litestream.trivyignore`, STATE.
- Verify: deploy once for real on the live stack with a backup; run a deliberate bad-image deploy and confirm rollback.
- Execution notes (L3a):
  - Drill in a throwaway project (`-p career-os-drill`, own images `career-os-drill-*`, app on `127.0.0.1:18380`, no `.env`, real `backup-db.sh` against the drill's own container): a good deploy returned `/readyz` 200 on the new image. A deploy whose binary exits at start ("restarting") was rolled back automatically, exit 1, and `/readyz` was 200 again on the old image. The live `career-os` project (same container IDs and uptime) and its image tags were untouched. The drill override is not committed.
  - Rollback tags are named after the project (`<project>-<svc>:rollback`), so a drill can never overwrite the live `career-os-*` rollback tags. Compose image names are retagged from `:rollback`, then the services are recreated with `up -d --no-deps --force-recreate`.
  - A rollback that cannot start (for example a migration left the database newer than the old image accepts) never restores the database by itself: the script exits non-zero and prints the restore command (the README steps) with the exact backup file from step 2. Take the restore decision by hand; with Litestream running, follow `docs/architecture.md`.
  - A failed build restarts nothing and puts the compose image names back on the running images. The checkout checks (on `main`, clean, fast-forward to `origin/main`) can only be skipped with `--no-pull-check`, for drills.
  - No `org.opencontainers.image.revision` label exists in the Dockerfiles, so none was added; the script prints the git SHA and each service's image ID and created time.
  - Review fixes: `deploy.sh` takes the CI lock itself, once, before the backup, and holds it through build, restart, check and rollback (so do not run it under `scripts/queue.sh`); the EXIT trap is set up front and releases the lock only when `LOCKED=1`, which is set right after `acquire_lock` succeeds; SIGINT/SIGTERM go through it. A signal after the restart but before the check finishes prints that the new containers are unverified and the exact retag and `up` commands to roll back by hand; the trap never rolls back itself. For the live project `career-os`, `--no-pull-check` and `DEPLOY_BACKUP_CMD` are refused. Container lookups use `ps -a`, so an exited container's image still gets the rollback tag.
  - `/readyz` is checked on every service that publishes a port (`app`); the scanner is checked through its Docker healthcheck.
  - Stale-container bug, found on the first live deploy (2026-12-02, merge `2b94699`): the script reported success, but `app` and `scanner` still ran the old images. `up -d` keeps a container whose compose config is unchanged even when the image name now points at a new build, and the report read the container's image, not the name's. The live stack was never switched and stayed healthy on the old code; no rollback was needed. Fix (`fix/evo30-deploy-recreate`): the forward and rollback `up` use `--force-recreate`; after each `up` every container's image ID must equal the ID of the image the compose file names (for a rollback, the `:rollback` ID), otherwise the run fails and rolls back (or prints the restore hint); the success report prints both IDs; the script ends with `deploy.sh exit N`. Tests cover a stale container on the forward and on the rollback `up`.
  - Self-update bug, found on the live deploy (2026-12-02): the checkout check fast-forwards `scripts/deploy.sh`, and bash kept running the code it had loaded, so that deploy ran the previous version (no `--force-recreate`, no image check) and reported success. Fix (`fix/evo30-deploy-reexec`): when the fast-forward changes `scripts/deploy.sh`, the run re-executes the new script with the same arguments, once (`DEPLOY_REEXECED=<sha>`, the commit it re-exec'd into, stops a second re-exec into the same commit; a library it sources changing also triggers it), before the lock, backup, tags, build or up. A failed rollback retag now prints `ROLLBACK FAILED: could not retag <image>` and the restore hint, then exits non-zero.
  - Execution notes (L3b):
    - Parity: every check in the retired `ci.yml` maps to a function in `scripts/ci-local.sh` (full table in the L3b PR body). Two gaps remain, for the owner. (1) `on: push` to `main` is not run locally, so the gate covers PR heads only. The ruleset sets `strict_required_status_checks_policy`, so a PR must be up to date with `main` before it merges, which makes the post-merge run mostly redundant. (2) actionlint and zizmor have no workflow files left to lint. `check_workflows` stays and runs only if a workflow file comes back.
    - Added `npm audit --omit=dev --audit-level=high` after `npm ci` in `check_web` and `check_scanner`. Both returned 0 vulnerabilities on 2026-12-02.
    - AGENTS.md rules 3 and 6 now name the local gate, `local-ci/gate` and `scripts/merge-pr.sh`. (Previously `merge-pr.sh` ignored labels; Goal 4 was subsequently implemented so `scripts/ci-watch.sh` + `scripts/merge-pr.sh --automerge` act on the `automerge` label for green owner non-fork non-draft PRs.)
    - Docs completed in the combined EVO-29 P6 + EVO-30 docs PR: `README.md`, `docs/trust.md`, `docs/architecture.md`, `CONTRIBUTING.md`, `deploy/trivy/litestream.trivyignore`, and `project/STATE.md` are now updated (`AGENTS.md` rule 6 and `plan.md:21` were already updated with the `automerge` label implementation).
