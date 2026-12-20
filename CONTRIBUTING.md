# Contributing & Repository Workflow

PR-only and linear. GitHub is the whole workflow: checks, review, merge, deploy.

1. **Never push to `main`, never force-push.** Branch, open a PR, add follow-up commits.
2. **`CI Gate` is the required check,** plus the owner's review on CODEOWNERS paths.
3. **Nobody merges by hand.** Agents open PRs through the Agent PR workflow and mark them ready; the Auto-merge sweep arms squash auto-merge and GitHub merges when the `main` ruleset is satisfied ([change control](docs/runbooks/change-control.md)).
4. **Merging to `main` releases** (`.github/workflows/release.yml`): Deploy runs D1 migrations, then the Worker, when runtime code changed.

Agents take work from [`docs/studio/ROADMAP.md`](docs/studio/ROADMAP.md) as the [operating model](docs/studio/OPERATING-MODEL.md) describes.

## What CI runs

| Job | Checks |
|---|---|
| Lint | Biome |
| Web | `pnpm audit`, typecheck, tests, build |
| Worker | `pnpm audit`, typecheck, tests, bundle dry run |
| Web (WebKit on iPhone sizes) | Playwright end-to-end tests, including the owner-locked acceptance tests |
| Assets | manifest, exports, loaders |
| Security | gitleaks, zizmor (workflow audit), secret-env check |
| Check | `scripts/check.sh`: repo scripts, hooks, roadmap |

Actions are pinned by commit SHA; Dependabot keeps npm and Actions current.

## Before you push

Run `bash scripts/check.sh` (`--full` adds build and e2e). See `AGENTS.md`, rule 3.

## Conventions

- Conventional-style subjects: `worker: add jobs list endpoint`.
- A decision that changes architecture gets an ADR in `docs/adr/`; an operational change gets a runbook update in the same PR.
- Migrations are numbered, append-only, and backward compatible with the previous Worker version.
