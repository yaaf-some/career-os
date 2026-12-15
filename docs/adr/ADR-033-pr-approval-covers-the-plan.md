# ADR-033: The owner's PR approval covers the infra plan shown on the PR

- **Status:** superseded 2026-12-15 by ADR-046: PRs no longer get a real plan, so the owner approves each plan in the release instead. Accepted 2026-12-11 (the owner asked for infra to work like every other change: one approval on the PR, nothing to approve after it).
- **Supersedes:** ADR-032 point 6 (infra kept a second approval in `infra-apply`).

## Context

Since ADR-032 a change ships on the owner's PR approval alone, except a change under `infra/`: its release stopped at `infra-apply` for a second approval of a plan the owner had already read on the PR. ADR-032 kept that step because the plan at apply time can differ from the one on the PR (Cloudflare changed since, or several infra PRs land together).

## Decision

1. **Each PR plan records what it would change.** The Infra plan job fingerprints the plan (`infra/scripts/plan-approval.sh`: sha256 of the sorted resource changes, with before, after and unknown values; no-ops and data reads left out) and writes it in a commit status, `infra-plan/approved-plan`, on the PR's commit. Only the hash is public, never the values.
2. **The release applies only a plan the owner approved.** On `main`, Infra plans again and applies straight away only when that fingerprint equals one recorded by `github-actions[bot]` on the commit the owner's latest decisive review approved, for a PR merged in this release, and recorded before that review. A plan that changes nothing needs no approval.
3. **Any other plan waits for the owner** in `production-approval` (the reviewer-gated environment manual releases already use; the job fails closed if it has no reviewer): a manual run, several infra PRs whose combined plan nobody saw, or drift since the PR's plan. The apply job checks the plan file's fingerprint again before `tofu apply plan.bin`.
4. **`infra-apply` keeps the write token, limited to `main`, with no reviewer.** The release refuses to skip the owner unless `infra-apply` has a deployment-branch policy, because without a reviewer that policy is what keeps the token away from other branches.
5. The destroy and replace gate (`allow-destroy` label) is unchanged.

## Consequences

- (+) One approval per change for the owner, infra included: read the plan on the PR, approve, and it ships.
- (+) What is applied is provably the plan the owner was shown; anything else still stops for the owner.
- (−) Approving an infra PR is now the last look before Cloudflare changes. Read the plan in the PR's Infra summary first.
- (−) A same-repository PR workflow could write a forged status. It would need the exact fingerprint of the release's real plan, on the commit the owner approved, before the approval, and a PR changing workflows is high risk and needs that approval itself.
- (−) Owner step, once: remove the required reviewer from `infra-apply` and keep it limited to `main`. Until then an approved plan still waits there.
