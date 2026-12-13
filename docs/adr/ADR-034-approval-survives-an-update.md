# ADR-034: An approval survives an update that keeps the PR's own change

> Amended by ADR-040 and ADR-041 (2026-12-13): scoped CODEOWNERS review replaces the Risk Gate; the ruleset is code.

- **Status:** accepted, 2026-12-11 (the owner's "One approval only": a PR whose change the owner approved must not need a second approval because its branch was brought up to date).
- **Amends:** ADR-032 point 3 (how an approval carries over).

## Context

ADR-032 let an approval carry over a rebase or restack when the PR's change kept its patch-id, but only "if GitHub has not dismissed it", and it compared against a patch-id that Risk Gate wrote into a commit status when the owner approved.

On 2026-12-11 the owner approved #354 (WaterLine, Out at sea). It was built on #346's branch but opened against `main`, not linked as a stack. When #346 merged, the branch was brought up to date by merging `main` into it. GitHub dismissed the approval in the pusher's name with "The merge-base changed after approval", and Risk Gate went red, although #354's own change was exactly what the owner approved. The owner had to approve it again.

Two things made that happen:

- GitHub's stale-approval dismissal (on in the `main` ruleset) dismisses an approval on any push that moves the merge base, not only when the change changes. Only GitHub's own stack restack is exempt, and agents do not always manage to link a stack.
- Risk Gate treated a dismissed approval as no approval, and measured the change only from the merge base. For a PR that sat on another PR's branch, the approved commit's diff from `main` still held the PR below, so it could not match the head's diff after that PR merged.

The status-based record also had a known weakness (ADR-032, consequences): a workflow in a same-repository PR could write a forged status, held off only by GitHub's dismissal.

## Decision

1. **Risk Gate and Deploy decide from git objects alone** (`.github/scripts/approved-diff.sh`, tested offline). The approval carries from the approved commit to the head when the head's change from its merge base with `main` has the same patch-id as the approved commit's change, measured either from its own merge base or from the final commit of a PR already merged to `main` that the approved commit was built on. That PR's change reached `main` through its own gates, so only what the approved commit adds on top of it belongs to this PR. If that PR's branch moved on after the approval (for example `main` was merged into it before it merged), the measure is taken from the last commit of that branch the approved commit was built on, never from a commit of `main` (#355, Dec 11). No commit status is written or read, so nothing a PR can write takes part.
2. **A dismissal by GitHub does not withdraw the approval.** The owner's latest decisive review counts if it approves, or if it approved and someone other than the owner dismissed it (GitHub dismisses in the pusher's name). Whether the change is still the one approved is decided by point 1. A dismissal by the owner, or a later change request, withdraws it.
3. **Stale-approval dismissal stays on** in the ruleset. It no longer decides anything, since the ruleset requires no approval count and Risk Gate is the gate, but GitHub's page still shows "dismissed" on such an approval. Risk Gate's summary says when an approval carried over.

## Consequences

- (+) Bringing a branch up to date, rebasing, restacking, or moving a PR onto `main` after the PR below merges needs no new approval, stacked or not.
- (+) The forged-status path in ADR-032 is gone.
- (−) A merge of `main` that needed conflict resolution carries over only if the resolution left the PR's own change exactly as approved; anything else needs a new approval, as it should.
- (−) The approved commit must still be fetchable from GitHub after a force-push. GitHub keeps such commits; if one were gone, Risk Gate would fail closed and ask for a new approval.
- (−) GitHub's page shows the approval as dismissed even when it carried over. Turning off stale-approval dismissal in the ruleset would remove that, but is a settings change and not needed for the gate.
