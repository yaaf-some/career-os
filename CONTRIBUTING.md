# Contributing & Repository Workflow

PR-only and linear. GitHub is the whole workflow: checks, review, merge, deploy.

1. **Never push to `main`, never force-push.** Branch, open a PR, add follow-up commits.
2. **`CI Gate` is the only required check.** It runs on every PR and in the merge queue.
3. **Squash-merge** through GitHub: `gh pr merge <N> --squash --auto`.
4. **Merging to `main` deploys** (`.github/workflows/deploy.yml`): D1 migrations, then the Worker.
5. **Infra is applied only by `infra.yml`**, on `main` only (ADR-046, ADR-047). A PR touching `infra/` gets `tofu fmt` and `tofu validate` with no credentials; after merge the release makes the real plan (15-minute read-only OIDC token from `apps/sts`), shows it in the run summary, and a plan that changes something waits for the owner as required reviewer of `infra-apply` before the apply. No local state, no laptop.

## What CI runs

| Job | Checks |
|---|---|
| worker | `npm audit`, typecheck, tests, `cf build` and `cf deploy --prebuilt --dry-run` bundle |
| sts | `npm audit`, typecheck, tests, `cf build` and `cf deploy --prebuilt --dry-run` bundle |
| web | `npm audit`, typecheck, tests, build |
| infra | `tofu fmt -check`, `tofu init -backend=false`, `tofu validate` |
| security | gitleaks, zizmor (workflow static audit), secret-env check |

Actions are pinned by commit SHA; Dependabot keeps npm, OpenTofu providers and Actions current.

## Before you push

Run what CI runs for the surfaces you touched (see `AGENTS.md`, rule 3).

## Conventions

- Conventional-style subjects: `worker: add jobs list endpoint`.
- A decision that changes architecture gets an ADR in `docs/adr/`; an operational change gets a runbook update in the same PR.
- Migrations are numbered, append-only, and backward compatible with the previous Worker version.
