# ADR-053: A change gate that approves protected changes, report-only first

- **Status:** phase 1 (report only) accepted when the owner approves the pull request that adds it. Enforcement is a separate decision.
- **Builds on:** ADR-030, ADR-041, ADR-046.

## Context

The owner asked for deploy, security, database and test-gate changes to be approved automatically, safely. Today the only control is a code-owner review, and it is weaker than it looks: cloud agent sessions act as the owner's account, and GitHub asks no code-owner review of a PR the owner's account opens.

## Decision

One required check, "Change Gate", eventually judges protected changes for every author:

1. Deterministic rules classify the diff: `BLOCK > OWNER > REVIEW > AUTO`, strictest wins, unknown goes to the owner. `AUTO` is deliberately narrow: a migration made only of plain new tables, indexes and nullable or defaulted columns, or a new gate test file. Workflow changes go to the owner, except pinned-commit bumps, which are `REVIEW`.
2. A model reviewer with no tools reads only computed facts and the diff, never the PR's text. It can only hold a pass back; code checks its quotes against the diff.
3. A dedicated GitHub App posts the check, from a workflow that runs `main`'s copy, with its key in a `main`-only environment. The ruleset pins the check to that App, so no session or branch workflow can forge it.
4. The gate, the CODEOWNERS list, `REVIEW.md` and these guidelines always go to the owner.

Phase 1, this change, builds the rules, the guidelines, the reply check and a neutral report. No model is called, no secret is added, and the ruleset is unchanged.

## Before enforcing

- Sessions must stop acting as the owner (a separate account), or "the owner approved" proves nothing.
- The Cloudflare token in `deploy.yml` must not be readable while the build and tests run.
- The reviewer runs twice, in two file orders, and any disagreement goes to the owner; main's tests run against the PR's code; action tags are checked against their commits.
- At least 20 protected PRs scored, no `AUTO` the owner would have refused, every planted case refused.
- The ruleset also targets `refs/heads/main`, not only the default branch.

## Rejected

GitHub Models (retired 2026-07-30), an agent approving as the owner (that is forgery), `pull_request_target`, ruleset "required reviewers" (not offered on user-owned repositories), Workers AI (its free allowance is the app's).

## Rollback

Delete `change-gate-report.yml`. Once enforcing: remove the required check from the ruleset and restore the CODEOWNERS lines.
