# Change control: risk tiers, the Risk Gate and the production approval

Status: UNVERIFIED (written 2026-12-11; no drill captured yet).

**When:** setting up the gate once, approving a high-risk PR or release, changing what counts as high risk.

## How it works

Every PR is sorted into a tier by the files it touches. The list is `.github/risk-paths`; the classifier is `.github/scripts/risk-tier.sh`, and both are read from `main`, never from the PR, so a PR cannot lower its own tier. Where `main` has no classifier yet (this change's own PR, and any PR opened before it merged), the gate counts the PR as high.

| Tier | What it covers | Who may merge | Before Deploy |
|---|---|---|---|
| low | `web/`, `docs/` (not `docs/trust.md`), Worker tests, markdown | an agent, once CI Gate is green | nothing extra |
| medium | the rest of `worker/`, `widget/`, anything not listed | an agent, once CI Gate is green | nothing extra |
| high | access, env, CSP, CSRF and app wiring in the Worker, the posting guard, migrations, `wrangler.jsonc`, dependencies, `.github/`, `infra/`, `.claude/`, every `AGENTS.md`, `CLAUDE.md`, `docs/trust.md` | an agent, once the owner has approved the latest commit of the App's PR and both gates are green; the owner, for a PR opened under his account | nothing extra: the owner's PR approval is the release approval (ADR-032) |

Four layers enforce it, and none of them depends on an agent behaving (the agent threat model in `docs/trust.md` says what each is trusted for):

1. **Risk Gate** (`.github/workflows/risk.yml`) labels the PR `risk:low`, `risk:medium` or `risk:high`. For high, the check stays red until the owner's latest review approves the PR's latest commit.
2. **The ruleset** on `main` (`.github/rulesets/main.json`, live as "Protect main") requires `CI Gate` and `Risk Gate`, squash merges only, no deletion or force-push, with no bypass for anyone. Until the owner applies it (ADR-031, owner steps), the live ruleset requires only `CI Gate`, so a red Risk Gate does not block a merge.
3. **One approval, checked again at deploy** (ADR-032). The owner's approval of the PR is the release approval: a push to `main` deploys without waiting. Before it ships, Deploy's "Owner approved the PR" job checks that the commit is the merge of exactly one PR to `main` and, when Release works out the tier of what it ships as high (outside `infra/`, whose plan Infra checks against the owner's approval itself, ADR-033), that the owner's latest review approved that PR's final commit. Anything else is refused. A manual run of Release or Deploy came through no review, so it still waits for the owner in the `production-approval` environment; that job checks that the environment really has a required reviewer and refuses to deploy if not, because GitHub creates a named environment with no protection on first use.
4. **CODEOWNERS** lists the high paths on their own, so GitHub asks the owner to review them.

### Agent briefs

Work for an agent starts as an issue from the **Agent brief** form (`.github/ISSUE_TEMPLATE/agent-brief.yml`): the goal, what done means, the expected risk tier, and what is out of bounds. Add the `agent-ready` label when an agent may pick it up. The agent links the brief in its PR (`Brief: #n`) and fills the template's "Made by" lines with the agent, model and session, so the history shows which changes an agent made and with what.

Risk Gate compares the PR's tier with the brief's expected risk. A PR riskier than its brief gets the `risk:above-brief` label and a warning: the work reached further than you planned, so read the high-risk paths it lists. It does not change the gate; the tier alone does.

## Setup (owner, once)

Preconditions: you are signed in to GitHub as the repository owner, in a terminal with `gh`.

1. Apply the ruleset. If `main` already has one (`gh api repos/{owner}/{repo}/rulesets`; here "Protect main"), update it in place, keeping its id, and remove classic branch protection, whose admin exemption is a bypass (ADR-031, owner steps):
   ```
   gh api -X PUT repos/{owner}/{repo}/rulesets/<id> --input .github/rulesets/main.json
   gh api -X DELETE repos/{owner}/{repo}/branches/main/protection
   ```
   On a repository with no ruleset yet, create it with `gh api -X POST repos/{owner}/{repo}/rulesets --input .github/rulesets/main.json`.
2. Give the approval environment a required reviewer: you. In the browser: Settings → Environments → `production-approval` (if a Release run already ran, GitHub created it empty on first use, so open that one; otherwise New environment) → tick Required reviewers, add yourself → leave "Prevent self-review" off (you are the only reviewer) → **Save protection rules** (nothing applies until you press it) → Deployment branches: Selected, `main`. The environments list should then show "1 protection rule" under it. It holds no secrets. If Release still fails with "production-approval has no required reviewer", the rule was not saved.
3. Create the labels once, so the first PR does not create them with default colours: `risk:low`, `risk:medium`, `risk:high`, `risk:above-brief`, `agent-brief`, `agent-ready`.

**Verify:** open a PR that touches only `docs/`: Risk Gate passes with `risk:low`. Open one that touches `worker/src/csrf.ts`: Risk Gate fails with "waiting for … to approve". Run Deploy by hand: it stops at "Owner approval" until you approve.

**Rollback:** delete the ruleset (`gh api -X DELETE repos/{owner}/{repo}/rulesets/<id>`) and the environment. Release then deploys without the approval step only after you also revert the workflow change, because the approval job fails closed without a reviewer.

## Approving a high-risk PR

Read the "High-risk paths in this PR" list in the Risk Gate summary, and the reviewer agent's review if it is turned on ([reviewer-agent.md](reviewer-agent.md); a second opinion that never counts as an approval), review those files, then approve the PR in GitHub. Risk Gate re-runs on your review and turns green. That run then re-runs the red Risk Gate left on the same commit from before your approval (the "Refresh earlier Risk Gate results" job), because GitHub keeps every run's result and the old red one would otherwise still block the merge. If the PR stays blocked anyway, re-run the failed Risk run's jobs in Actions. A push that changes the PR after your approval needs a new approval. A rebase, a merge of `main` into the branch, or a restack that leaves the PR's own change exactly as you approved it does not: Risk Gate compares the change's patch-id at your approved commit with the head's, from git, and your approval carries over (ADR-032, ADR-034). That holds even when GitHub shows your approval as dismissed, because GitHub dismisses on any push that moves the merge base. For a PR that was built on another PR's branch, the change is measured from that PR's final commit once it has merged. Deploy checks the same way before it ships.

### Stacks

An agent splits work of several steps into a stack: one small App PR per step, each opened on the branch of the PR below (Agent PR with `inputs[base]`, `docs/runbooks/cloud-sessions.md`), linked as a GitHub stack. Approve each layer as it is ready. The stack merges from the bottom up; when a layer merges, GitHub rebases the ones above onto `main`, and your approval of each carries over that restack because its change is unchanged. A PR that was built on the branch below but not linked as a stack carries over the same way when it is brought up to date after the layer below merges (ADR-034). With auto-merge on every PR, approving is still your only step. Release ships every commit since the last successful release and Deploy checks each one, so a stack that lands as several commits is checked commit by commit.

### Owner-authored high-risk PRs

Claude sessions sign in to GitHub as the owner, and GitHub does not let anyone approve their own PR. A high-risk PR opened under the owner's account, by the owner or by a session that did not use Agent PR, cannot pass Risk Gate. Close it and open the same branch through the **Agent PR** workflow (Actions → Agent PR → Run workflow from `main`, with the branch and a title), so the App is the author and the owner approves it in a normal review (ADR-031). Agents never merge such a PR: AGENTS.md rule 4 forbids it, and the agent guard refuses a merge call on a `risk:high` pull request opened under the owner's account, and on one with no risk label (`.claude/hooks/guard.sh`). The layers and their limits are in `docs/trust.md` §6.

Until the owner applies the ruleset with Risk Gate required (ADR-031), GitHub lets an admin merge past a red Risk Gate, and sessions push as the owner, an admin. Then the guard is what holds an agent to the owner's approval. Once it is applied, no one merges past Risk Gate without first switching the ruleset off, which is in the audit log. Deploy checks the owner's approval again before it ships a high-risk change (ADR-032).

### Agent PRs opened by the agent App

Agents open their PRs through the **Agent PR** workflow (`.github/workflows/agent-pr.yml`), which opens them as the `career-os-agent` GitHub App. The PR's author is then the App, so the owner approves a high-risk agent PR in a normal review and Risk Gate passes. The design and the owner's steps to create the App are ADR-030 (`docs/adr/ADR-030-agent-github-identity.md`). Until the App exists, the workflow fails with "The agent App is not set up yet", and agents open PRs directly as before. Change `RISK_APPROVER` (repository variable) only if the approver is not the repository owner; the agent guard cannot read repository variables, so it then also needs `RISK_APPROVER` set in the session's environment.

**Who merges it.** Your approval is the decision; the merge click is not. Once `main` requires both gates (ADR-031), the agent turns on auto-merge when it opens the PR, and GitHub merges it after your approval turns Risk Gate green; the guard refuses auto-merge while `main` does not require both. Otherwise, once your latest review approves the App PR's latest commit and `CI Gate` and `Risk Gate` are green on it, the agent may squash-merge it (AGENTS.md rule 4). The merge call pins that commit (`-f sha=<head sha>`), so GitHub refuses it if anything was pushed after your approval, and the agent guard checks the author, your approval, the commit and both gates before it lets the call through. A push after your approval dismisses it, so the agent has to wait for a new one. You can still merge it yourself; nothing waits on the agent. What you give up is the merge as a last look: anything you approve may reach `main` without you pressing Merge. Your approval is also the release approval: `main` deploys on its own after the merge (ADR-032).

## Releases

A merge to `main` deploys on its own (ADR-032). Deploy checks that the commit came from a merged PR and, for a high-risk release, that your latest review approved its final commit, then migrates D1, ships the Worker, runs the smoke test and rolls the Worker back if it fails ([deploy.md](deploy.md)). Changes under `infra/` still wait for you in `infra-apply` after you read the plan.

If Deploy refuses a release ("did not come from a merged pull request" or "does not approve its final commit"), nothing shipped. To ship that commit anyway, run Release by hand: Actions → Release → Run workflow, then the run's "Owner approval (manual release)" → Review deployments → approve.

## Changing what counts as high risk

Edit `.github/risk-paths` (itself high risk) and add a case to `.github/scripts/risk-tier.test.sh`. Keep CODEOWNERS in step. Risk Gate and the agents' protected-paths hook (`.claude/hooks/protected-paths.sh`) both read `.github/risk-paths` directly, so they follow without a change.
