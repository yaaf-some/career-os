# Contributing & Repository Workflow

`career-os` enforces a strict, PR-only linear workflow backed by GitHub Repository Rulesets and the local stack-aware CI gate (`local-ci/gate`, EVO-30).

## Branch & Merge Rules

1. **Never push directly to `main` and never force-push.** All changes land through feature branches and pull requests (`git push` only; add follow-up commits rather than rewriting PR history).
2. **Squash-only linear history.** PRs squash-merge into `main` through `scripts/merge-pr.sh N` (`--match-head-commit`), which refuses unless `local-ci/gate` is `success` on the current head commit and review threads are resolved.
3. **Auto-merge & Dependabot policy:**
   - GitHub auto-merge and release workflows are retired; Dependabot PRs do not run automatically on the host. Inspect the diff first, then gate and merge manually with `scripts/ci-local.sh --pr N` and `scripts/merge-pr.sh N`.
   - Owner PRs (non-fork, non-draft) inside an approved plan may carry the `automerge` label, which `scripts/ci-watch.sh` merges automatically through `scripts/merge-pr.sh --automerge` once `local-ci/gate` is green on the current head.

## Local Stack-Based CI & Deploy

- **`scripts/ci-local.sh` (`local-ci/gate`):** Runs inside `~/Code/career-os-ci` on the host Mac (watched every 2 minutes by `deploy/launchd/com.career-os.ci.plist.example` -> `scripts/ci-watch.sh`). Detects changed paths and runs only affected stacks (`scripts`, `rust`, `web`, `scanner`, `ai-bridge`, `docker-app`, `docker-scanner`, `docker-thirdparty`) alongside `security` (`gitleaks` + `scripts/pii-scan.sh`), `cargo audit`, `npm audit --omit-dev --audit-level=high` (Node 26), `hadolint`, container smoke tests, and local `Trivy` scans.
- **`scripts/queue.sh`:** Shares the CI lock (`~/.career-os-ci/lock`) so heavy local test/build commands wait cleanly behind active gates and deploys.
- **`scripts/deploy.sh`:** Builds `app` and `scanner` locally on OrbStack from clean `main` (`pull_policy: never`), takes a backup via `scripts/backup-db.sh`, tags `:rollback`, force-recreates containers, checks `/readyz` and image IDs, and rolls back automatically on failure. GHCR is no longer published.
