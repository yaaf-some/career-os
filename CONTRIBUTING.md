# Contributing & Repository Workflow

`career-os` is PR-only and linear. GitHub is the whole workflow: the checks, the review, the merge.

## Branches and merges

1. **Never push to `main`, never force-push.** Branch, open a PR, add follow-up commits rather than
   rewriting pushed history.
2. **`CI Gate` is the gate.** It runs on every PR and in the merge queue, and it is the required check on
   `main`. There is no local gate, and no status to post by hand.
3. **Squash-merge through GitHub:** `gh pr merge <N> --squash --auto`. The ruleset enforces linear history,
   blocks deletion and force-push, and requires review threads to be resolved.
4. **`automerge` label** on an owner PR inside an approved plan: GitHub's native auto-merge finishes the job
   once `CI Gate` is green. Dependabot PRs are inspected, then merged the same way.

## What CI runs

`ci.yml` selects jobs from the changed paths, so a docs-only PR finishes in seconds:

- **rust-lint** — `cargo fmt --check`, `cargo clippy --all-targets --all-features -- -D warnings`
- **rust-test** — `cargo test --locked`, OpenAPI export + validate, `cargo audit`
- **web** — `npm ci`, `npm audit --omit=dev`, typecheck, test, build
- **scanner** — `npm ci`, `npm audit --omit=dev`, test
- **containers** — only when the image inputs change: hadolint, arm64 native build, smoke test, Trivy
- **thirdparty** — Trivy on the digest-pinned Garage, Litestream and RustiCal images
- **security** — gitleaks, `scripts/pii-scan.sh`, actionlint, zizmor

`release.yml` publishes `career-os-app` and `career-os-scanner` to GHCR on `main`, with an SBOM, provenance
and a keyless cosign signature. `security-scan.yml` re-scans the published and pinned images weekly, because
CVEs arrive without a commit.

## Deploying

The live stack runs on the Mac mini. Deploy from a clean `main` with `bash scripts/deploy.sh --slug <name>`:
it backs up the database, builds `app` and `scanner` on OrbStack, tags `:rollback`, waits for `/readyz` and
rolls back automatically if the new containers don't come up.

## Before you push

Run the checks for the surfaces you touched — the same commands CI runs. If several heavy runs would compete
for the machine, put them through `scripts/queue.sh <command>`.
