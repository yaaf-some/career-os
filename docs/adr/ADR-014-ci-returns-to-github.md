# ADR-014 · CI returns to GitHub Actions; the local gate is retired

**Status:** Accepted · 2026-12-05 · supersedes the CI half of EVO-30 (`project/archive/changes/EVO-30-local-ci/`)

## Context

EVO-30 moved CI onto the Mac mini: `scripts/ci-local.sh` posted the `local-ci/gate` status, a launchd
watcher gated and merged owner PRs, and the GitHub workflows were deleted. The stated reason was that
Actions was "slow and heavy".

Measured against the run history, that was mostly wrong. Across the last 30 CI runs the median was about a
minute and the p90 about seven. What actually cost time:

- **The macOS `ai-bridge` job.** 47–56 s warm, **838 s cold**, at the 10× macOS minute rate — for a crate
  that EVO-28 deletes. One cold run set the wall clock for the whole PR.
- **The container build on every Rust or web change** (250–408 s). It recompiles what `rust-test` and `web`
  had already compiled, on every PR.
- **`cache-to: type=gha,mode=max` on every run.** `mode=max` exports every intermediate layer of a
  cargo-chef build. The repo cache budget is 10 GB, so those exports evicted the Rust and npm caches, which
  then went cold — the cold starts fed themselves.
- **`CI Gate` counted `cancelled` as failure,** so one slow job timing out turned an otherwise green PR red.
- **`push: main` re-ran everything** the PR had just proved, and the strict ruleset forced a full re-run on
  every rebase.

The local gate also had a real cost of its own: a dedicated worktree, a lock shared with deploys, a launchd
watcher, four scripts and their tests, and a trust argument (scanners must come from the trusted checkout,
never the PR under test) that only exists because PR code was running on the deploy host.

## Decision

CI runs on GitHub-hosted runners again. `ci.yml` is the only gate; `release.yml` publishes images from
`main`; `security-scan.yml` re-scans published and pinned images weekly. `scripts/ci-local.sh`,
`ci-watch.sh`, `merge-pr.sh` and the `com.career-os.ci` launchd job are deleted.

The workflow keeps what was right and fixes what was wrong:

1. **No macOS job.** `ai-bridge` is being removed (EVO-28); a macOS-only check, if ever needed, runs on
   `main`, never on PRs.
2. **Container builds only when image inputs change** (Dockerfiles, lockfiles, compose, trivy ignores), and
   they write cache only from `main`. `mode=max` on a PR is banned.
3. **`save-if` on `main` only** for the Rust cache: PR caches are scoped to their PR and cannot be read by
   anyone else, so saving there only spends the 10 GB budget.
4. **`rust-lint` split from `rust-test`** so a formatting or lint failure returns in ~40 s.
5. **`CI Gate` treats `skipped` and `success` as pass**, and only `failure`/`cancelled` as fail.
6. **`merge_group` is supported**, so the merge queue can replace "update the branch and re-gate".
7. **Nothing runs on the deploy host.** A PR cannot execute code on the machine that serves the app.

Deploy stays on the host: `scripts/deploy.sh` builds and restarts the stack with a backup and automatic
rollback. Publishing to GHCR is an artifact and a signature, not a deploy path — the host still builds its
own images (`pull_policy: never`), so a compromised registry cannot change what runs.

## Consequences

- The required check is now `CI Gate` (the job name) instead of the `local-ci/gate` status context. The
  ruleset must name it, or no PR can merge.
- Free minutes on a public repo; the arm64 runner is native, so container builds need no QEMU.
- A PR can no longer be gated offline. If Actions is down, merging waits.
- `scripts/queue.sh` and `scripts/lib/ci-lock.sh` stay: `deploy.sh` takes the lock, and local heavy runs
  still take turns.
