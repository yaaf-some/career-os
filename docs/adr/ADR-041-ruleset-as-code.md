# ADR-041: The rules of main are code, proven by a canary; one list of protected paths; no custom approval machinery

- **Status:** accepted, 2026-12-13 (the owner approved the design: a separate admin GitHub App, and no `risk:*` labels). Decision 2 amended 2026-12-15 by ADR-047: `rulesets.yml` and `rulesets-apply` are removed; the owner sets the rules in GitHub Settings while `ruleset-conformance.yml` continues checking drift and running the canary weekly.
- **Amends:** ADR-040 (the informational Risk label and the Deploy approval re-check go away; rollout is no longer an owner procedure), ADR-032 and ADR-034 (superseded: custom approval provenance and patch-id carry-over are removed), ADR-031 (the ruleset is now applied and verified by workflows), ADR-030 and ADR-036 (Agent PR and the sweep arm auto-merge only while the live ruleset is ready). ADR-033 (infra plan approval) and ADR-035 stand.
- **Scope:** a single-owner hobby repository. A larger project would add required reviewers, a merge queue and stricter environments; this ADR records that they cost more than they protect here.

## Context

ADR-040 moved the owner's review to GitHub's own mechanism (CODEOWNERS plus a ruleset with `require_code_owner_review`), but left three things that still depended on the owner or on luck:

1. **The ruleset was applied by hand**, in a particular order, from a runbook ("Setup (owner, once)"). A procedure the owner has to remember is a procedure that gets skipped or done in the wrong order.
2. **Three lists of protected paths** (CODEOWNERS, `.github/risk-paths`, the edit hook) had to be kept the same by hand, and a Risk label, a Deploy approval re-check and a patch-id carry-over kept doing work that the ruleset already does.
3. **Whether code-owner review blocks a merge with zero required approvals was an assumption.** GitHub's documentation is silent on that case. If it fails open, a protected path would merge on a green `CI Gate` alone, silently.

## Decision

1. **CODEOWNERS is the one list.** It carries `#! rails` section markers, and `.github/scripts/codeowners.sh` (pure bash, tested offline) matches paths against it. The edit hook asks before an agent edits a rail and notes the owner review for any other listed path; the reviewer agent selects PRs with the same matcher. `risk.yml`, `risk-paths`, `risk-tier.sh`, `brief-risk.sh` and the `risk:*` labels are deleted.
2. **The ruleset and repository settings are files.** `.github/rulesets/main.json` and `.github/repo-settings.json` are applied by `rulesets.yml` on a push to `main` that changes them, as a **separate admin GitHub App** (Administration: write) whose key sits in the `rulesets-apply` environment; the workflow limits that environment to `main` on every run. The agent App cannot change rulesets. Without the admin App the workflow only warns.
3. **Fail safe, then prove.**
   - Agent PR and the Auto-merge sweep arm auto-merge only while `ruleset.sh ready` passes on the live rules (`CI Gate` required and code-owner review required). A ruleset that was never applied, or was loosened, leaves PRs open and unarmed, not merged.
   - `ruleset-conformance.yml` diffs the live ruleset and settings against the files and runs a **canary**: two throwaway PRs as the agent App, never armed for auto-merge, excluded from the sweep. The PR touching a CODEOWNERS path must be `blocked` once `CI Gate` is green; the PR touching none must be `clean`. Failures open one issue labelled `ruleset`; a green run closes it.
4. **No custom approval machinery.** The ruleset already decides whether a PR can merge, so Deploy only checks that every commit it ships came from exactly one merged PR (`release-provenance.sh pr`). Approval re-checks, patch-ids and `approved-diff.sh` are deleted. Manual releases still wait in `production-approval`; infra applies keep ADR-033.
5. **Sessions never merge.** The guard refuses `gh pr merge`, `pulls/N/merge` and turning on `ccr/auto_merge`; Agent PR arms auto-merge and GitHub merges. The guard is a seatbelt; the ruleset is the gate.
   Amended 2026-12-22 (owner): a Claude Code Project thread may merge its own green PR when auto-merge did not arm ([operating model](../studio/OPERATING-MODEL.md#merging)). The ruleset still applies.

## Consequences

- (+) The owner's only recurring action is reviewing a PR on a protected path. Everything else, including the rules themselves, is a reviewed change to a file.
- (+) One list of protected paths, so the hook, the reviewer agent and GitHub cannot disagree.
- (+) A silent fail-open of code-owner review is caught within a week at most, and while the ruleset is wrong nothing is auto-merged.
- (+) Roughly a thousand lines of approval and classifier scripts are gone.
- (−) The canary opens two PRs a week and one more after each change to the ruleset files; each is closed unmerged. They cost CI minutes (path-filtered, so little).
- (−) The admin App is a second credential. Creating it is the one thing the repository cannot do for itself; until it exists the ruleset stays as last applied and conformance reports any drift.
- (−) `rulesets-apply` is protected by its main-only branch policy, which the workflow itself maintains, so the very first run on `main` is the first time the policy exists. The key is only ever reachable from workflows that exist on `main`.

## Verification

`ruleset.test.sh`, `codeowners.test.sh`, `release-provenance.test.sh`, `guard.test.sh` and `protected-paths.test.sh` run offline in CI. The live behaviour is verified by Ruleset conformance, whose canary is the check. The risk in Context item 3 was checked by hand on 2026-12-13: PR #380 (agent App author, `.github/` paths, `CI Gate` green, auto-merge armed) stayed `blocked` and unmerged, so code-owner review does hold at zero required approvals. The same check showed that a PR authored by the code owner is not held (a canary opened under the owner's login came back `clean`), which is why the canary must run as the App and refuses a verdict otherwise.
