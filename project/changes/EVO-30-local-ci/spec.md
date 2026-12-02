# EVO-30 · Run CI on the Mac, retire the GitHub workflows

**Status:** In Progress (L1 started 2026-12-02; owner approved all four recommended decisions). Owner asked on 2026-12-02: CI is too heavy and slow for GitHub's free tier; it should run on the Mac that deploys the app, and leave GitHub.
**Linear:** to be created.

## Problem and facts

* The repo is public, so GitHub-hosted runners are free, but the heavy runs are slow: a Rust or container change takes about 6 minutes (Rust job, an arm64 container build with Trivy, a macOS runner job, third-party image scans); a docs-only change takes about 30 seconds. Stacked PRs get no CI until retargeted, which cost real time in EVO-27a.
* `main` is **not protected** on GitHub, so `CI Gate` is advisory today. The `automerge` label merges as soon as the workflow runs; nothing stops a red PR. AGENTS rule 6 (no direct push, no force-push) is policy only.
* Every agent session already runs the full local checks before a PR (AGENTS rule 3), so the GitHub run mostly repeats them.
* The Mac deploys the app and already has Rust, Node, Docker (OrbStack) and `gh`. The live stack pulls images that `release-images.yml` builds, signs (cosign) and attests on GHCR. This single-user app has no outside consumer of those images.
* The Mac is a 16 GB M2 mini that also runs the live app and Ollama, so local CI must be polite: one gate at a time, low priority, bounded parallelism.

## Goals

1. **One local gate** (`scripts/ci-local.sh`) that runs the same checks as `ci.yml`, only for the stacks a PR changes: Rust (fmt, clippy `-D warnings`, test, OpenAPI export check, `cargo audit`), web (typecheck, test, build), scanner tests, ai-bridge build and tests, hadolint, container builds with Trivy, third-party image scans, gitleaks, a PII scan of the diff, actionlint if workflows remain.
2. **Real enforcement.** The gate publishes the commit status `local-ci/gate` on the PR head through the GitHub API. `main` gets branch protection that requires that status and a pull request, and blocks force-push and deletion, so rule 6 holds technically, for me and for any agent.
3. **Automatic.** A launchd agent watches open PRs, runs the gate once per new head commit (low priority, one at a time) and reports the status. Running `scripts/ci-local.sh --pr N` by hand does the same.
4. **Merge from here.** `scripts/merge-pr.sh N` refuses unless `local-ci/gate` is green for the current head, then squash-merges. The `automerge` label keeps its meaning (owner's PRs inside an approved plan) but is applied by this script, not a workflow.
5. **Deploy from here.** `scripts/deploy.sh` backs up the database, builds the images from `main` on OrbStack, tags the running ones as the rollback, restarts the stack, checks `/healthz` and `/readyz`, and rolls back on failure. GHCR is no longer needed.
6. **Remove** `ci.yml`, `release-images.yml` and `auto-merge.yml` from GitHub.

## Non-goals

* No self-hosted GitHub runner (it would still be GitHub orchestrated and needs the repo to trust a long-lived token and workflow code from PRs).
* No change to what the checks cover; the local gate is not weaker than today's.
* No hosted replacement. If the Mac is off, PRs wait; nothing merges unchecked.
* Cosign signing, SBOM and provenance attestations on images are dropped (no external consumer; Trivy still scans every image locally). Say so in `docs/trust.md`.

## Design

* **Where it runs.** A dedicated worktree `~/Code/career-os-ci` (never the working checkout), `git fetch origin pull/N/head`, reset to the head SHA, run, post status. Clean builds use the existing cache dirs (`CARGO_TARGET_DIR` slot, npm cache) so a typical run is faster than GitHub's cold cache.
* **Which checks.** Path filters copied from `ci.yml` (`changes` job): `crates/**`, `web/**`, `scanner/**`, `ai-bridge/**` (if present), `Dockerfile*` and compose, `.github/**`, docs only (runs gitleaks and PII scan only).
* **Politeness.** `nice -n 15`, `cargo ... -j 2`, `docker build` one at a time, a lock file so two gates never overlap, and it defers while load is high (`sysctl vm.loadavg`). Output in `~/Library/Logs/career-os-ci/<pr>-<sha>.log`; the status description carries a one-line summary.
* **Status API.** Uses the `gh` login already on the Mac (scope `repo:status`). States `pending`, `success`, `failure`, `error`. Context `local-ci/gate`. The log path is in the description, not a URL.
* **Branch protection.** Required status `local-ci/gate`, require a PR, no force-push, no deletion, applies to admins. Setting this changes repository settings: owner approval required (part of this spec).
* **Offline robustness.** Remove the `# syntax=docker/dockerfile:1` line from the Dockerfiles (it makes BuildKit download a frontend image on every build and timed out on 2026-12-02), and pin base images by digest as they already are.
* **Dependabot.** Keeps opening PRs; they run through the same local gate, and merging stays a manual `scripts/merge-pr.sh`. The Dependabot auto-merge workflow goes away.
* **Supply chain.** `cargo audit`, `npm audit` and Trivy remain gates (AGENTS rule 7).

## Decisions to confirm

1. **Delete all three workflows**, or keep a tiny GitHub job (gitleaks) as a second opinion? Recommended: delete all; gitleaks and the PII scan run locally before and after push.
2. **Protect `main`** with the required status `local-ci/gate`, admins included. Recommended: yes.
3. **Drop image signing and attestations.** Recommended: yes.
4. **Build images locally and stop using GHCR** for the live stack. Recommended: yes.

## Acceptance criteria

1. `scripts/ci-local.sh --pr N` on a Rust-only PR runs exactly the Rust, hadolint-free subset; on a docs-only PR runs only gitleaks and the PII scan; on a container change runs build and Trivy; each posts `local-ci/gate`.
2. A PR with a failing test cannot be merged: the status is `failure`, `gh pr merge` is refused by GitHub, and `scripts/merge-pr.sh` exits non-zero.
3. A new push to a PR resets the status to `pending` and re-runs; a stale green status never applies to a new head.
4. Two PRs opened together are run one after the other, never together, and the live app stays healthy while a gate runs (checked once with a full gate during a live session).
5. `scripts/deploy.sh` builds and starts the stack, `/readyz` returns 200, a deliberately broken image triggers the automatic rollback, and a backup file exists afterwards.
6. After the workflows are removed, `main` still cannot receive a direct push or force-push.
7. Secrets scan and PII scan fail a PR that adds a planted fake secret or personal email (tested with a throwaway branch).
8. `docs/trust.md`, `docs/architecture.md`, `README.md`, `AGENTS.md` (rules 3 and 6), `project/STATE.md` describe the new flow.

## Docs impact

AGENTS.md rules 3 and 6 (the gate runs locally; merge only through `scripts/merge-pr.sh`), `docs/trust.md` (no image signing; gates), `docs/architecture.md` (CI and deploy), README "Operate" table, `deploy/launchd/` new plist template, `project/STATE.md`.
