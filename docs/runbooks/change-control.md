# Change control: risk tiers, the Risk Gate and the production approval

Status: UNVERIFIED (written 2026-12-11; no drill captured yet).

**When:** setting up the gate once, approving a high-risk PR or release, changing what counts as high risk.

## How it works

Every PR is sorted into a tier by the files it touches. The list is `.github/risk-paths`; the classifier is `.github/scripts/risk-tier.sh`, and both are read from `main`, never from the PR, so a PR cannot lower its own tier. Where `main` has no classifier yet (this change's own PR, and any PR opened before it merged), the gate counts the PR as high.

| Tier | What it covers | Who may merge | Before Deploy |
|---|---|---|---|
| low | `web/`, `docs/` (not `docs/trust.md`), Worker tests, markdown | an agent, once CI Gate is green | nothing extra |
| medium | the rest of `worker/`, `widget/`, anything not listed | an agent, once CI Gate is green | nothing extra |
| high | access, env, CSP, CSRF and app wiring in the Worker, the posting guard, migrations, `wrangler.jsonc`, dependencies, `.github/`, `infra/`, `.claude/`, every `AGENTS.md`, `CLAUDE.md`, `docs/trust.md` | an agent, once the owner has approved the latest commit of the App's PR and both gates are green; the owner, for a PR opened under his account | the owner approves `production-approval` |

Four layers enforce it, and none of them depends on an agent behaving (the agent threat model in `docs/trust.md` says what each is trusted for):

1. **Risk Gate** (`.github/workflows/risk.yml`) labels the PR `risk:low`, `risk:medium` or `risk:high`. For high, the check stays red until the owner's latest review approves the PR's latest commit.
2. **The ruleset** on `main` (`.github/rulesets/main.json`) requires `CI Gate` and `Risk Gate`, squash merges only, no deletion or force-push.
3. **production-approval.** Release works out the tier of what it ships (outside `infra/`, which already waits in `infra-apply`). A high release, and every manual run of Release or Deploy, waits for the owner in the `production-approval` environment. That job checks that the environment really has a required reviewer and refuses to deploy if not, because GitHub creates a named environment with no protection on first use.
4. **CODEOWNERS** lists the high paths on their own, so GitHub asks the owner to review them.

### Agent briefs

Work for an agent starts as an issue from the **Agent brief** form (`.github/ISSUE_TEMPLATE/agent-brief.yml`): the goal, what done means, the expected risk tier, and what is out of bounds. Add the `agent-ready` label when an agent may pick it up. The agent links the brief in its PR (`Brief: #n`) and fills the template's "Made by" lines with the agent, model and session, so the history shows which changes an agent made and with what.

Risk Gate compares the PR's tier with the brief's expected risk. A PR riskier than its brief gets the `risk:above-brief` label and a warning: the work reached further than you planned, so read the high-risk paths it lists. It does not change the gate; the tier alone does.

## Setup (owner, once)

Preconditions: you are signed in to GitHub as the repository owner, in a terminal with `gh`.

1. Apply the ruleset:
   ```
   gh api -X POST repos/{owner}/{repo}/rulesets --input .github/rulesets/main.json
   ```
   If a ruleset or branch protection for `main` already exists, compare it first (`gh api repos/{owner}/{repo}/rulesets`) and keep whichever rule is stricter.
2. Give the approval environment a required reviewer: you. In the browser: Settings → Environments → `production-approval` (if a Release run already ran, GitHub created it empty on first use, so open that one; otherwise New environment) → tick Required reviewers, add yourself → leave "Prevent self-review" off (you are the only reviewer) → **Save protection rules** (nothing applies until you press it) → Deployment branches: Selected, `main`. The environments list should then show "1 protection rule" under it. It holds no secrets. If Release still fails with "production-approval has no required reviewer", the rule was not saved.
3. Create the labels once, so the first PR does not create them with default colours: `risk:low`, `risk:medium`, `risk:high`, `risk:above-brief`, `agent-brief`, `agent-ready`.

**Verify:** open a PR that touches only `docs/`: Risk Gate passes with `risk:low`. Open one that touches `worker/src/csrf.ts`: Risk Gate fails with "waiting for … to approve". Run Deploy by hand: it stops at "Owner approval" until you approve.

**Rollback:** delete the ruleset (`gh api -X DELETE repos/{owner}/{repo}/rulesets/<id>`) and the environment. Release then deploys without the approval step only after you also revert the workflow change, because the approval job fails closed without a reviewer.

## Approving a high-risk PR

Read the "High-risk paths in this PR" list in the Risk Gate summary, and the reviewer agent's review if it is turned on ([reviewer-agent.md](reviewer-agent.md); a second opinion that never counts as an approval), review those files, then approve the PR in GitHub. Risk Gate re-runs on your review and turns green. A push after your approval needs a new approval (the check compares the approved commit with the PR's head).

### Owner-authored high-risk PRs

Claude sessions sign in to GitHub as the owner, and GitHub does not let anyone approve their own PR. A high-risk PR opened under the owner's account, by the owner or by an agent before the agent App is set up (below), cannot pass Risk Gate. The owner reads it and merges it in the browser with "Merge without waiting for requirements to be met (bypass rules)". Agents never use the bypass: AGENTS.md rule 4 forbids it, and the agent guard refuses a merge call on a `risk:high` pull request opened under the owner's account, and on one with no risk label (`.claude/hooks/guard.sh`). The layers and their limits are in `docs/trust.md` §6.

This is the honest limit of the setup: a session pushes with the owner's credentials, so an agent that ignored its rules could also bypass. The production-approval step still stops a high-risk change at deploy.

### Agent PRs opened by the agent App

Agents open their PRs through the **Agent PR** workflow (`.github/workflows/agent-pr.yml`), which opens them as the `career-os-agent` GitHub App. The PR's author is then the App, so the owner approves a high-risk agent PR in a normal review and Risk Gate passes; the bypass is left for the owner's own PRs. The design and the owner's steps to create the App are ADR-030 (`docs/adr/ADR-030-agent-github-identity.md`). Until the App exists, the workflow fails with "The agent App is not set up yet", and agents open PRs directly as before. Change `RISK_APPROVER` (repository variable) only if the approver is not the repository owner; the agent guard cannot read repository variables, so it then also needs `RISK_APPROVER` set in the session's environment.

**Who merges it.** Your approval is the decision; the merge click is not. Once your latest review approves the App PR's latest commit and `CI Gate` and `Risk Gate` are green on it, the agent may squash-merge it (AGENTS.md rule 4). The merge call pins that commit (`-f sha=<head sha>`), so GitHub refuses it if anything was pushed after your approval, and the agent guard checks the author, your approval, the commit and both gates before it lets the call through. A push after your approval dismisses it, so the agent has to wait for a new one. You can still merge it yourself; nothing waits on the agent. What you give up is the merge as a last look: anything you approve may reach `main` without you pressing Merge. A high release still waits for you in `production-approval`.

## Approving a release

Actions → the Release run → "Owner approval (high-risk release)" → Review deployments → approve. The run summary's "Release risk" line says why it asked. Approve only what you meant to ship; reject to stop Deploy (Release then ends, and you re-run it when ready).

## Changing what counts as high risk

Edit `.github/risk-paths` (itself high risk) and add a case to `.github/scripts/risk-tier.test.sh`. Keep CODEOWNERS in step. Risk Gate and the agents' protected-paths hook (`.claude/hooks/protected-paths.sh`) both read `.github/risk-paths` directly, so they follow without a change.
