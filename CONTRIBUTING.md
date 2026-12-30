# Contributing & Repository Workflow

PR-only and linear. GitHub is the whole workflow: checks, review, merge, deploy.

1. **Never push to `main`, never force-push.** Branch, open a PR, add follow-up commits.
2. **`CI Gate` is the required check,** plus the owner's review on CODEOWNERS paths.
3. **GitHub does the merging.** No agents merge directly. Follow the [cloud workflow](docs/runbooks/cloud-sessions.md) for verified ready PRs through Agent PR; the Auto-merge sweep arms squash auto-merge and GitHub merges when the `main` ruleset is satisfied ([change control](docs/runbooks/change-control.md)).
4. **Runtime changes release** (`.github/workflows/release.yml`): Deploy validates the credentialless build handoff, acquires reviewed configuration/migrations independently, migrates D1 and promotes the Worker. Docs/tests-only changes skip production.

Agents take work from [`docs/studio/ROADMAP.md`](docs/studio/ROADMAP.md) as the [operating model](docs/studio/OPERATING-MODEL.md) describes.

## What CI runs

CI runs in lanes picked from the PR's paths; a lane that doesn't apply is skipped and counts as passed. A PR that only touches agent rules or docs runs the first two lanes, with no install.

| Lane | Runs when | Checks |
|---|---|---|
| Security | always | gitleaks, zizmor (workflow audit), secret-env check |
| Rules | always | `scripts/check.sh --rules`: agent rails tests, shellcheck, studio scripts, roadmap, no new skipped tests |
| Lint | code Biome reads changed | Biome |
| Web | game code changed | `pnpm audit`, typecheck, tests, build |
| Web (WebKit on iPhone sizes) | game code changed | Playwright end-to-end tests, including the owner-locked acceptance tests |
| Worker | API or shared code changed | `pnpm audit`, typecheck, tests, actual local D1, bundle dry run |
| Stateful voyage | Web or Worker changes | Complete real WebKit voyage with exact pass receipt, not skipped/expected failure |
| Assets | 3D assets changed | manifest, exports, loaders |

Markdown never starts a code lane. Godot engine experiments build only on `waterline/godot-*` branches or by hand.

Actions are pinned by commit SHA; Dependabot keeps npm and Actions current.

## Before you push

Run `bash scripts/check.sh` (`--full` adds build and e2e). See `AGENTS.md`, rule 3.

## Conventions

- Conventional-style subjects: `worker: add jobs list endpoint`.
- A decision that changes architecture gets an ADR in `docs/adr/`; an operational change gets a runbook update in the same PR.
- Migrations are numbered, append-only, and backward compatible with the previous Worker version.
