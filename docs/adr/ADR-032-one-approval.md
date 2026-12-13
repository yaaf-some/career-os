# ADR-032: The owner's PR approval is the only approval

> Superseded in part by ADR-041 (2026-12-13): Deploy no longer re-checks approvals or patch-ids; it checks only that each commit came from one merged PR. "One approval only" stands, enforced by the ruleset.

- **Status:** accepted, 2026-12-11 (the owner chose "One approval only", and asked for auto-merge and PR stacking with the right gates for agentic work, with no commands or steps for him after approving).
- **Builds on:** ADR-030 (the agent App opens agent PRs), ADR-031 (the ruleset requires CI Gate and Risk Gate, with no bypass), `docs/runbooks/change-control.md`.

## Context

Since ADR-031, every commit on `main` is the squash merge of a pull request that passed CI Gate and Risk Gate, and for a high-risk change Risk Gate stays red until the owner's latest review approves the PR. No one, the owner included, can merge past that.

Three things still made the owner do more than approve:

- **A second approval.** A high-risk release waited in the `production-approval` environment, so each change was approved twice, once on the PR and again in Actions, for the same commit. Waiting releases also piled up behind each other.
- **Approvals tied to one commit.** Risk Gate passed only when the approved commit was the PR's head. Any rebase, including GitHub's own restack of a stacked PR after the layer below merges, needed a new approval although nothing in the PR had changed.
- **Release judged one commit.** Release classified only `HEAD^..HEAD`. A stack lands as several squash commits in one push, and a release cancelled or replaced while it waited shipped its commits later without having judged them, so infra changes in them could also be skipped.

GitHub stacked pull requests (generally available 2026-10-06, all github.com plans, REST `/repos/{owner}/{repo}/stacks`) retain approvals over a restack whose diff is unchanged, even with stale-approval dismissal on, which `main` has. Gerrit has done the same for years ("trivial rebase").

## Decision

1. **A push to `main` deploys without waiting.** The owner's approval of each PR is the release approval. Manual runs of Release or Deploy came through no review, and `workflow_dispatch` can run any branch, so they still wait in `production-approval`, which keeps its reviewer. No settings change.
2. **Deploy checks the approvals again before it ships** (the `provenance` job, `.github/scripts/release-provenance.sh` and `approved-diff.sh`, tested offline). Every commit since the last successful release must be the squash merge of exactly one PR to `main`. For a commit whose own change is high risk, the owner's latest decisive review must approve that PR's final commit, or an earlier commit with the same change (below). Anything else is refused and nothing ships.
3. **An approval carries over an unchanged change.** When the owner approves, Risk Gate records the PR's change as a patch-id (`git patch-id --stable` of the diff from the merge base) in a commit status, `risk-gate/approved-diff`, written by `github-actions[bot]`. A later head with the same patch-id keeps the approval, if GitHub has not dismissed it. Both must hold: GitHub's dismissal catches a changed PR, and the patch-id catches a dismissal that did not happen. Statuses from any other creator are ignored. *Amended by ADR-034: the patch-ids are compared from git objects, without a status, and an approval GitHub dismissed on a push still carries when the change is the same.*
4. **Release ships everything since the last successful release**, not one commit: the infra diff, the release tier and Deploy's checks all cover that range. A manual run, or a history with no earlier release, is a full, high-risk release.
5. **Agents stack.** Work of more than one step becomes a stack of small App PRs (Agent PR with `inputs[base]`, which links them through the stacks API), each approved on its own, with auto-merge on every one. If the stack cannot be made, the PR still targets the branch below, and GitHub retargets it to `main` when that branch merges and is deleted (`delete_branch_on_merge` is on).
6. **Infra keeps its plan approval** (superseded by ADR-033: the PR approval now covers the plan shown on the PR). A change under `infra/` still waits in `infra-apply`, where the owner approves the plan the apply will run, because the plan at apply time can differ from the one on the PR.
7. **After the deploy, as before:** a D1 restore point before migrating, the smoke test after promotion, and an automatic Worker rollback when it fails.

## Consequences

- (+) One action per change for the owner: approve. Merge, release and deploy follow on their own.
- (+) Stacks keep each review small and land without re-approval after each restack.
- (+) Every commit that ships is checked against the approval of the PR it came from.
- (−) The approval on the PR is the last look before production. Approve only what you mean to ship.
- (−) A workflow in a same-repository PR could write a forged `risk-gate/approved-diff` status. It would still need GitHub to leave the owner's approval undismissed after the PR changed, which stale-approval dismissal prevents, and such a PR is high risk itself.
- (−) The smoke test only proves Access refuses an unauthenticated request; a broken Worker behind Access would pass it. An authenticated health check needs a service token in GitHub (owner step, tracked separately).
- (−) A Worker rollback does not undo a D1 migration; migrations must stay backward compatible (`docs/runbooks/deploy.md`).

## What changes at a larger scale

A team and many agents would add a merge queue (main stays green when PRs that pass alone break together; GitHub offers it to organization repositories), per-author and per-path autonomy earned from measured revert rates with automatic kill switches, canary or percentage rollouts with automatic rollback on error-rate thresholds, signed build provenance (SLSA), and an approval policy engine instead of shell checks. At one owner, one user and a free plan, those cost more than they protect.

## Rollback

Revert this change. Push releases then wait in `production-approval` again for high-risk changes, and approvals are tied to one commit again.
