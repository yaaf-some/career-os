# ADR-053: A change gate on Cloudflare, report-only first

- **Status:** proposed. Phase 1 (report only) is accepted when the owner approves the pull request that adds it and deploys the Worker. Enforcement is a separate decision.
- **Builds on:** ADR-030, ADR-041, ADR-046.

## Context

The owner asked for deploy, security, database and test-gate changes to be approved automatically and safely, on Cloudflare. Today the only control is a code-owner review, and it is weaker than it looks: cloud agent sessions act as the owner's account, and GitHub asks no code-owner review of a PR that account opens.

## Decision

A separate Worker (`gate/`), deployed by the owner and by nothing else, judges protected changes:

1. Fixed rules classify the diff: `BLOCK > OWNER > REVIEW > AUTO`, strictest wins, unknown or any error goes to the owner. `AUTO` is deliberately narrow: a migration made only of plain new tables, indexes and nullable or defaulted columns, or a new gate test file.
2. A Workers AI model with no tools reads computed facts and diffs, never the PR's text. It runs twice and can only hold a pass back; code checks its quotes.
3. It posts the result as its own GitHub App. It polls on a cron, so it has no inbound address and one secret.
4. The gate itself, CODEOWNERS and `REVIEW.md` always go to the owner.

Phase 1 posts a neutral check only.

## Why Cloudflare and not Actions

In Actions the gate is a workflow in this repository, and a session that can approve as the owner can also change it. A hand-deployed Worker keeps its running code and key outside anything a pull request reaches. This holds only while agents have no Cloudflare write access to Workers.

## Limits

- **Model quality is unmeasured.** Report-only is how it gets measured.
- **Allowance.** The app's own cap is 8,000 of the 10,000 free Neurons a day, leaving about 2,000 for the gate: a few reviews a day. When it is spent, the answer is "owner".
- **CPU.** The free plan allows 10 ms a run; not measured on Cloudflare yet. It scores one PR a tick.
- It does not check that CI really ran, or run main's tests against the PR's code.
- There is no daily cap on model calls: many pushes of reviewable changes could use up the free Neurons the app also needs, losing a day of extraction (never a bill). The model is asked only when the rules say `AUTO` or `REVIEW`.
- A head is scored once. A later change on main, or a passing error, does not rescore it; push again. Enforcement must bind the verdict to main's commit too.
- One PR a tick, the 30 oldest open ones.

## Before enforcing

- A way for the owner to approve that an agent cannot use: an approve button on the Worker behind its own Cloudflare Access application, allowing the owner's email only and no service token (sessions hold one for the app). The other way is for sessions to stop acting as the owner.
- The ruleset requires "Change Gate" from the gate's App and also targets `refs/heads/main`.
- The Cloudflare token in `deploy.yml` must not be readable while the build and tests run.
- The check confirms a genuine `ci.yml` run for the head.
- At least 20 protected PRs scored, no `AUTO` the owner would have refused, every planted case refused.

## Rejected

A gate workflow in Actions (above), GitHub Models (retired 2026-07-30), an agent approving as the owner, `pull_request_target`, ruleset "required reviewers" (not offered on user-owned repositories).

## Rollback

Delete the Worker's cron trigger. Once enforcing: remove the required check from the ruleset and restore the CODEOWNERS lines.
