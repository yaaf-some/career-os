# Change control: CODEOWNERS, CI Gate and the main ruleset

Status: VERIFIED 2026-12-13 for the gate itself: PR #380 (authored by the agent App, on `.github/` paths) stayed `blocked` and unmerged with `CI Gate` green and auto-merge armed, so code-owner review holds with zero required approvals.

**When:** approving a protected-path PR, changing what needs the owner, or reading why a PR or release did not move.

## How it works

Every PR branches off `main` and merges alone (squash, no stacks). Two GitHub-native gates decide whether it lands, and neither is a custom check:

1. **`CI Gate`** (`.github/workflows/ci.yml`) is the only required status check. It always reports, and passes when every job that ran passed.
2. **Code-owner review.** `.github/CODEOWNERS` lists the protected paths. A PR that touches one shows GitHub's "Review required from code owner" and merges the moment the owner approves. A PR that touches none needs no review.

Agent PR (`.github/workflows/agent-pr.yml`) opens the PR as the `career-os-agent-ys[bot]` App. Opened ready, it arms squash auto-merge in the same step; opened as a draft (the studio loop's default, `docs/studio/OPERATING-MODEL.md`), the auto-merge sweep arms it once the session marks it ready. So a non-protected PR merges itself when `CI Gate` turns green, and a protected one merges itself when the owner approves. Sessions never switch auto-merge. The one case where a Project thread merges is in the [operating model](../studio/OPERATING-MODEL.md#merging); the guard refuses merges in sessions that run the hooks (ADR-041).

### What needs the owner (`.github/CODEOWNERS`, the one list)

- How code reaches production: `.github/`.
- Trust boundaries: `apps/worker/src/{access,env,security,csrf,app}.ts`, `apps/worker/src/guard/`, `apps/worker/migrations/`, `apps/web/cloudflare.config.ts`, `docs/trust.md`.
- The root `package.json` (the scripts CI runs) and the change gate (`gate/`, `scripts/gate.test.mjs`).
- Agent safety rails that software enforces (the `#! rails` section): `REVIEW.md`, `.claude/settings.json`, `.claude/hooks/`, `.claude/agents/`, `.codex/`, and the gates agents must pass: `scripts/check.sh` and `apps/web/e2e/acceptance/`.

Everything else auto-merges on `CI Gate`, the written rules and the roadmap included (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `docs/studio/`, ADR-052): `apps/web/` outside the acceptance tests, Worker routes and domain modules, `widget/`, `docs/` except `trust.md`, every `CONTEXT.md`, `.agents/skills/`, `.claude/skills/`, other tests, `biome.json`, `pnpm-workspace.yaml`, app `package.json` files and `pnpm-lock.yaml`.

The edit hook (`.claude/hooks/protected-paths.sh`) reads this file through `.github/scripts/codeowners.sh`: the hook asks before an agent edits a rail, and notes the owner review for any other listed path. There is no second list to keep in step.

### Nothing merges while the rules are wrong

- **Fail-safe.** Agent PR and the Auto-merge sweep arm auto-merge only while `.github/scripts/ruleset.sh ready` passes against the live rules (`CI Gate` required and code-owner review required). Otherwise the PR stays open, unarmed, with a warning.

### Releases

A merge to `main` runs Release (`release.yml`):

- Deploy runs only when the immediate merge carries runtime code (`apps/`, `packages/`, dependency files), excluding test-only paths. Docs, `.agents/`, `.claude/`, `.github/` and `widget/` merges skip it, even if an earlier runtime release failed. The next runtime release uses the last successful actual Deploy job, spanning intervening merges; missing history requires a manual owner-approved release.
- Deploy checks that every commit it ships came from exactly one merged PR (the ruleset already decided that PR could merge), then migrates D1, ships the Worker, smoke-tests and rolls back on failure ([deploy.md](deploy.md)).
- A manual Release run came through no PR review, so it waits in `production-approval`.

If Deploy refuses a release ("did not come from a merged pull request"), nothing shipped. Start Release by hand from Actions; it then waits in `production-approval`.

### Where work comes from

Work starts as a row in [`docs/studio/ROADMAP.md`](../studio/ROADMAP.md): goal, what done means, the acceptance check. An agent takes the next ready row with `pnpm roadmap next`, and its PR title carries the row's ID (`[S1-03] ...`). See [the operating model](../studio/OPERATING-MODEL.md).

## Change gate (report only, not deployed yet)

`gate/worker.js` is a Cloudflare Worker of its own that will score open PRs touching protected files and post a neutral check, "Change Gate (report only)": what an automated approval would decide, and why. It blocks and approves nothing. The plan and its limits are in [ADR-053](../adr/ADR-053-change-gate.md). Its tests are `scripts/gate.test.mjs`.

**Deploy (the owner only, never CI or an agent).** A merge changes nothing that is running until the owner deploys.

1. GitHub → Settings → Developer settings → GitHub Apps → New: name `career-os-gate`, Homepage URL (required by the form; the repository URL will do), webhook off, repository permissions Checks *read and write*, Contents *read*, Pull requests *read*. Install it on this repository only. Note the App ID and generate a private key.
2. Cloudflare dashboard → Workers & Pages → Create → Worker named `change-gate` → Edit code: paste `gate/worker.js`, Deploy.
3. In its Settings: variables `REPO`, `APP_ID`, `MODEL` (values as in `gate/wrangler.jsonc`), secret `APP_PRIVATE_KEY` (the whole `.pem`), Workers AI binding `AI`, cron trigger `*/5 * * * *`, and turn the `workers.dev` address off.

From a Mac, `npx wrangler deploy -c gate/wrangler.jsonc` does step 2 and most of step 3; still set `APP_ID` and `APP_PRIVATE_KEY` in the dashboard. To stop it, delete the cron trigger (a later deploy adds it back).

## Approving a protected-path PR

Open the PR in GitHub and approve. Auto-merge does the rest. A new push dismisses the approval (`dismiss_stale_reviews_on_push`). So ask only when the review is done and CI is green, and push nothing afterwards, not even a merge of `main` unless there is a conflict.

### Owner-authored PRs on a protected path

GitHub does not hold a PR for code-owner review when its author is the code owner (nobody else is left to ask): a PR the owner opens under their own account merges once `CI Gate` is green, even on a protected path (observed 2026-12-13). Agent work is different, and it always goes through **Agent PR** (the dispatch in [cloud-sessions.md](cloud-sessions.md)), so the App is the author and the owner's review is required.

### Agent PRs

Agents open PRs only through Agent PR (ADR-030), always from a branch off `main`. There are no stacked PRs (ADR-040): a second step is a second branch off `main` once the first merges, or part of the same PR. The guard refuses a merge or turning auto-merge on from a session that runs the hooks; Project threads don't run them and follow the [operating model](../studio/OPERATING-MODEL.md#merging).

GitHub's closing keywords ("Closes #n") leave the issue open when the App's auto-merge merges the PR, so **Close linked issues** (`close-linked.yml`) closes them on merge: every open issue in this repository that the PR body names after close, fix or resolve (`.github/scripts/close-linked.sh`). It holds no secret and never closes a pull request. If an issue stays open after a merge, check that run.

## Changing what needs the owner

Edit `.github/CODEOWNERS` (protected, so the owner reviews it) and add a case to `.github/scripts/codeowners.test.sh` or `.claude/hooks/protected-paths.test.sh` if the behaviour is new. The hook and GitHub both follow the file; CI runs those tests.

## Changing the rules of main

Edit `.github/rulesets/main.json` or `.github/repo-settings.json` in a PR and update the setting in GitHub Settings → Rules → Rulesets (or Settings → General). To roll back, revert the PR and the setting.
