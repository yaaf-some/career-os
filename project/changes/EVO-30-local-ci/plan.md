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
- [x] `scripts/merge-pr.sh N`: refuses unless `local-ci/gate` is success for the current head SHA, then squash-merges; applies the `automerge` rule from AGENTS.
- [ ] Owner step (needs approval): protect `main` (require PR and `local-ci/gate`, no force-push, no deletion, include admins) via `gh api`; record the exact call in the PR.
- [x] Tests: merge refused on failure, on a stale SHA, and on a missing status.
- Verify: open a PR with a deliberately failing test, confirm the merge button and `gh pr merge` are blocked; fix it and merge through the script.
- Execution notes:
  - The watcher only runs PRs authored by the repository owner from branches in this repository. A gate builds and tests the PR's code on this Mac, so forks and other authors (Dependabot included) are run by hand with `scripts/ci-local.sh --pr N` after reading the diff.
  - The secret and PII scanners are run from the checkout that started the gate, not from the PR under test, so a PR cannot weaken the checks that judge it.
  - `merge-pr.sh` uses `gh pr merge --match-head-commit`, so a push after the gate cannot slip through.
  - Still to do after merge, each needing owner go-ahead (host and repository settings): install the launchd agent, and protect `main`.

## L3 · Local deploy, workflow removal, docs (about 350 lines)

- [ ] `scripts/deploy.sh`: backup (`scripts/backup-db.sh`), build images on OrbStack, tag current as `:rollback`, `docker compose up -d`, wait for `/readyz`, roll back on failure; prints image revisions.
- [ ] `docker-compose.yml`: `image:` names stay, `pull_policy: never` for `app` and `scanner` (touches compose: owner review).
- [ ] Delete `.github/workflows/ci.yml`, `release-images.yml`, `auto-merge.yml`; keep `.github/dependabot.yml`.
- [ ] Docs: AGENTS.md, README, `docs/trust.md`, `docs/architecture.md`, STATE.
- Verify: deploy once for real on the live stack with a backup; run a deliberate bad-image deploy and confirm rollback.
