# Change control: CODEOWNERS, CI Gate and the production approval

Status: UNVERIFIED (rewritten 2026-12-13 for ADR-040; the canary drill under "Setup" has not run yet).

**When:** applying the ruleset once, approving a protected-path PR or release, changing what needs the owner.

## How it works

Every PR branches off `main` and merges alone (squash, no stacks). Two GitHub-native gates decide whether it lands, and neither is a custom check:

1. **`CI Gate`** (`.github/workflows/ci.yml`) is the only required status check. It always reports, and passes when every job that ran passed.
2. **Code-owner review.** `.github/CODEOWNERS` lists the protected paths. A PR that touches one shows GitHub's "Review required from code owner" and merges the moment the owner approves. A PR that touches none needs no review.

Agent PR (`.github/workflows/agent-pr.yml`) opens the PR ready (not draft) as the `career-os-agent-ys[bot]` App and arms squash auto-merge in the same step. So a non-protected PR merges itself when `CI Gate` turns green, and a protected one merges itself when the owner approves. Nobody presses Merge. The Auto-merge workflow sweeps every 15 minutes and after each CI run to re-arm any agent PR where that failed.

### What needs the owner (CODEOWNERS, kept 1:1 with `.github/risk-paths`)

- How code and infra reach production: `.github/`, `infra/`, `apps/sts/`.
- Trust boundaries: `apps/worker/src/{access,env,security,csrf,app}.ts`, `apps/worker/src/guard/`, `apps/worker/migrations/`, `apps/worker/wrangler.jsonc`, `docs/trust.md`.
- Agent safety rails: `AGENTS.md`, `CLAUDE.md`, `.claude/settings.json`, `.claude/hooks/`, `.agents/hooks.json`, `.agents/hooks/`.

Everything else auto-merges on `CI Gate`: `apps/web/`, Worker routes and domain modules, `widget/`, `docs/`, every `CONTEXT.md`, `.agents/runs/` and `skills/`, `.claude/skills/`, tests, `biome.json`, `pnpm-workspace.yaml`, and `package.json` / `pnpm-lock.yaml` (CI runs `pnpm audit --prod --audit-level=high`, `--frozen-lockfile`, the budget check, typecheck, unit tests and WebKit E2E).

### The Risk label is information

`risk.yml` labels each PR `risk:low`, `risk:medium` or `risk:high` from `.github/risk-paths` (read from `main`, so a PR cannot lower its own tier) and writes the protected paths into its summary. Its `Risk Gate` check always passes and is not required. The label tells you what to read, and drives two things: the agent guard refuses an agent merge of a `risk:high` PR without the owner's approval of that exact commit, and Deploy checks the owner's approval of a high-risk release (below). The `risk:above-brief` label still flags a PR riskier than its Agent brief.

### Releases

A merge to `main` runs Release (`release.yml`):

- Deploy and Conformance run only when the merge carries runtime code (`apps/`, `packages/`, dependency files) or an infra apply. Docs, `.agents/`, `.claude/`, `.github/` and `widget/` merges skip them.
- Deploy checks the commit is the merge of one PR and, for a high-risk release outside `infra/`, that the owner's latest review approved that PR's final commit (ADR-032), then migrates D1, ships the Worker, smoke-tests and rolls back on failure ([deploy.md](deploy.md)).
- `infra/` plans apply straight away when the plan is the one the owner approved on its PR, and wait in `infra-apply` otherwise (ADR-033).
- A manual Release run came through no review, so it waits in `production-approval`.

If Deploy refuses a release ("did not come from a merged pull request" or "does not approve its final commit"), nothing shipped. Run Release by hand: Actions → Release → Run workflow, then approve "Owner approval (manual release)".

### Agent briefs

Work starts as an issue from the **Agent brief** form (`.github/ISSUE_TEMPLATE/agent-brief.yml`): goal, what done means, expected risk, what is out of bounds. Add `agent-ready` when an agent may pick it up. The PR links it (`Brief: #n`) and fills the template's "Made by" lines.

## Setup (owner, once)

Order matters, and it is ruleset first. A PR runs its own copy of `risk.yml`, which always passes, and the old ruleset does not require a code-owner review, so merging the ADR-040 PR under the old ruleset would let it (and any later `.github/` PR) land on green CI alone. GitHub reads CODEOWNERS from the base branch, so with the new ruleset applied while `main` still has `* @yaaf-some`, every PR waits for you, including the ADR-040 PR. That is the safe window.

1. Apply the ruleset first, keeping its id (the ADR-040 PR stays a draft until then), and remove classic branch protection (its admin exemption is a bypass):
   ```
   gh api -X PUT repos/yaaf-some/career-os/rulesets/28168874 --input .github/rulesets/main.json
   gh api -X DELETE repos/yaaf-some/career-os/branches/main/protection
   ```
2. Land PRs already open from the App (#373, #375) or approve them; every PR now needs your review until the scoped CODEOWNERS is on `main`. A PR opened under your own account cannot be approved by you: reopen it through Agent PR.
3. Mark the ADR-040 PR ready, review it, approve it. It merges itself and the scoped CODEOWNERS takes effect.
4. Give `production-approval` a required reviewer (you): Settings → Environments → `production-approval` → Required reviewers → add yourself → leave "Prevent self-review" off → Save protection rules → Deployment branches: Selected, `main`. Without it, Release refuses to run.
5. Create the labels once: `risk:low`, `risk:medium`, `risk:high`, `risk:above-brief`, `agent-brief`, `agent-ready`.

**Verify (two canary PRs through Agent PR):** a docs-only PR merges by itself once `CI Gate` is green, with no click. A PR touching `.github/CODEOWNERS` shows "Review required from code owner", and merges by itself right after you approve. If the second merges without your approval, `require_code_owner_review` or CODEOWNERS is not live: re-check step 2.

**Rollback:** `git revert` the ADR-040 PR's ruleset change and PUT the previous `.github/rulesets/main.json` to the same id.

## Approving a protected-path PR

Read the protected paths in the Risk summary (and the reviewer agent's review if it is on, [reviewer-agent.md](reviewer-agent.md); a second opinion that never counts as approval), then approve in GitHub. Auto-merge does the rest. A new push dismisses your approval (`dismiss_stale_reviews_on_push`), so approve the final commit.

### Owner-authored PRs on a protected path

GitHub does not let anyone approve their own PR, and the ruleset has no bypass, so a PR the owner opens under their own account on a protected path can never merge. Close it and open the same branch through **Agent PR** (Actions → Agent PR → Run workflow from `main`, or the dispatch in [cloud-sessions.md](cloud-sessions.md)), so the App is the author and the owner approves it. The agent guard also refuses an agent merge of a `risk:high` PR opened under the owner's account (`.claude/hooks/guard.sh`).

### Agent PRs

Agents open PRs only through Agent PR (ADR-030), always from a branch off `main`. Stacked PRs are gone (ADR-040): a second step is a second branch off `main` once the first merges, or part of the same PR. The guard refuses turning on auto-merge by hand while `main` does not require `CI Gate` and a code owner's review, because auto-merge would otherwise skip the owner on a protected path.

## Changing what needs the owner

Edit `.github/CODEOWNERS` and `.github/risk-paths` together (both protected), and add a case to `.github/scripts/risk-tier.test.sh`. The agent protected-paths hook (`.claude/hooks/protected-paths.sh`) and Risk read `risk-paths` directly. Run `bash .github/scripts/risk-tier.test.sh` and `bash .claude/hooks/protected-paths.test.sh`.
