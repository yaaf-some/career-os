# Change control: CODEOWNERS, CI Gate and the main ruleset

Status: VERIFIED 2026-12-13 for the gate itself: PR #380 (authored by the agent App, on `.github/` paths) stayed `blocked` and unmerged with `CI Gate` green and auto-merge armed, so code-owner review holds with zero required approvals. Ruleset conformance repeats that proof every week; its first scheduled run on `main` is still pending (rewritten 2026-12-13 for ADR-041).

**When:** approving a protected-path PR, changing what needs the owner, or reading why a PR or release did not move.

Nothing on this page is a procedure the owner runs by hand to keep the system correct. The rules are files in the repository, GitHub applies them, and a workflow proves they hold.

## How it works

Every PR branches off `main` and merges alone (squash, no stacks). Two GitHub-native gates decide whether it lands, and neither is a custom check:

1. **`CI Gate`** (`.github/workflows/ci.yml`) is the only required status check. It always reports, and passes when every job that ran passed.
2. **Code-owner review.** `.github/CODEOWNERS` lists the protected paths. A PR that touches one shows GitHub's "Review required from code owner" and merges the moment the owner approves. A PR that touches none needs no review.

Agent PR (`.github/workflows/agent-pr.yml`) opens the PR ready (not draft) as the `career-os-agent-ys[bot]` App and arms squash auto-merge in the same step. So a non-protected PR merges itself when `CI Gate` turns green, and a protected one merges itself when the owner approves. Sessions never merge and never switch auto-merge; the guard refuses it (ADR-041).

### What needs the owner (`.github/CODEOWNERS`, the one list)

- How code and infra reach production: `.github/`, `infra/`.
- Trust boundaries: `apps/worker/src/{access,env,security,csrf,app}.ts`, `apps/worker/src/guard/`, `apps/worker/migrations/`, `apps/web/cloudflare.config.ts`, `docs/trust.md`.
- Agent safety rails (the `#! rails` section): `AGENTS.md`, `CLAUDE.md`, `.claude/settings.json`, `.claude/hooks/`, `.agents/hooks.json`, `.agents/hooks/`.

Everything else auto-merges on `CI Gate`: `apps/web/`, Worker routes and domain modules, `widget/`, `docs/`, every `CONTEXT.md`, `.agents/runs/` and `skills/`, `.claude/skills/`, tests, `biome.json`, `pnpm-workspace.yaml`, and `package.json` / `pnpm-lock.yaml`.

The edit hook (`.claude/hooks/protected-paths.sh`) reads this file through `.github/scripts/codeowners.sh`: the hook asks before an agent edits a rail, and notes the owner review for any other listed path. There is no second list to keep in step.

### The ruleset is code

| File | Holds | Applied by |
|---|---|---|
| `.github/rulesets/main.json` | the rules of `main`: `CI Gate` required, code-owner review required, zero required approvals, squash only, no bypass actors | `rulesets.yml` |
| `.github/repo-settings.json` | auto-merge on, squash only, delete branch on merge | `rulesets.yml` |

`rulesets.yml` runs when either file changes on `main`. It applies them as a separate admin GitHub App held in the `rulesets-apply` environment and limits that environment to `main` on every run. If that App is not configured it only warns; nothing is lost, because the next two mechanisms keep `main` safe either way.

### Nothing merges while the rules are wrong

- **Fail-safe.** Agent PR and the Auto-merge sweep arm auto-merge only while `.github/scripts/ruleset.sh ready` passes against the live rules (`CI Gate` required and code-owner review required). Otherwise the PR stays open, unarmed, with a warning.
- **Conformance** (`ruleset-conformance.yml`, weekly and after any change to those files). It checks the live ruleset and settings against the committed files, then opens two throwaway PRs as the agent App and never arms them: one on a CODEOWNERS path must be `blocked` once `CI Gate` is green (this is the proof that code-owner review holds with zero approvals), and one off those paths must be `clean`. Both are closed. A failure opens one issue labelled `ruleset`, and a green run closes it.

### Releases

A merge to `main` runs Release (`release.yml`):

- Deploy and Conformance run only when the merge carries runtime code (`apps/`, `packages/`, dependency files) or an infra apply. Docs, `.agents/`, `.claude/`, `.github/` and `widget/` merges skip them.
- Deploy checks that every commit it ships came from exactly one merged PR (the ruleset already decided that PR could merge), then migrates D1, ships the Worker, smoke-tests and rolls back on failure ([deploy.md](deploy.md)).
- `infra/` plans run on `main` only: a plan that changes something waits for the owner in `production-approval`, and one that changes nothing applies straight away (ADR-046).
- A manual Release run came through no PR review, so it waits in `production-approval`.

If Deploy refuses a release ("did not come from a merged pull request"), nothing shipped. Start Release by hand from Actions; it then waits in `production-approval`.

### Agent briefs

Work starts as an issue from the **Agent brief** form (`.github/ISSUE_TEMPLATE/agent-brief.yml`): goal, what done means, what is out of bounds. Add `agent-ready` when an agent may pick it up. The PR links it (`Brief: #n`) and fills the template's checklist.

## Approving a protected-path PR

Open the PR in GitHub and approve. Auto-merge does the rest. A new push dismisses the approval (`dismiss_stale_reviews_on_push`), so approve the final commit.

### Owner-authored PRs on a protected path

GitHub does not hold a PR for code-owner review when its author is the code owner (nobody else is left to ask): a PR the owner opens under their own account merges once `CI Gate` is green, even on a protected path (observed 2026-12-13 with a canary). That is the owner's own change, so it is fine. Agent work is different, and it always goes through **Agent PR** (the dispatch in [cloud-sessions.md](cloud-sessions.md)), so the App is the author and the owner's review is required. The canary therefore runs as the App; it refuses a verdict if its author is a code owner.

### Agent PRs

Agents open PRs only through Agent PR (ADR-030), always from a branch off `main`. There are no stacked PRs (ADR-040): a second step is a second branch off `main` once the first merges, or part of the same PR. The guard refuses any merge or auto-merge toggle from a session.

GitHub's closing keywords ("Closes #n") leave the issue open when the App's auto-merge merges the PR, so **Close linked issues** (`close-linked.yml`) closes them on merge: every open issue in this repository that the PR body names after close, fix or resolve (`.github/scripts/close-linked.sh`). It holds no secret and never closes a pull request. If an issue stays open after a merge, check that run.

## Changing what needs the owner

Edit `.github/CODEOWNERS` (protected, so the owner reviews it) and add a case to `.github/scripts/codeowners.test.sh` or `.claude/hooks/protected-paths.test.sh` if the behaviour is new. The hook and GitHub both follow the file; CI runs those tests.

## Changing the rules of main

Edit `.github/rulesets/main.json` or `.github/repo-settings.json` in a PR. The owner reviews it (both are under `.github/`); after it merges, `rulesets.yml` applies it and Ruleset conformance checks the result. To roll back, revert the PR.
