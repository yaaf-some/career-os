# ADR-032: The owner's PR approval is the only approval a release needs

- **Status:** accepted, 2026-12-11 (the owner chose "One approval only").
- **Builds on:** ADR-031 (the ruleset requires CI Gate and Risk Gate, with no bypass), `docs/runbooks/change-control.md`.

## Context

Since ADR-031, every commit on `main` is the squash merge of a pull request that passed CI Gate and Risk Gate, and for a high-risk change Risk Gate stays red until the owner's latest review approves the PR's final commit. No one, the owner included, can merge past that.

Release then asked the owner a second time: a high-risk release waited in the `production-approval` environment before Deploy. On 2026-12-11 that meant approving each change twice, once on the PR and again in Actions, for the same commit. The second approval added no information the first did not have, and waiting releases piled up behind each other.

## Decision

1. **A push to `main` deploys without waiting.** The owner's approval of the PR is the release approval.
2. **Deploy checks that approval again before it ships** (`provenance` job in `.github/workflows/deploy.yml`, logic in `.github/scripts/release-provenance.sh`, tested offline): the commit must be the merge of exactly one merged PR to `main`, and for a high-risk release the owner's latest decisive review must approve that PR's final commit. Anything else is refused, so a commit that reached `main` some other way, for example after someone switched the ruleset off, does not ship on its own.
3. **Manual runs still wait.** A hand-run Release or Deploy came through no review, and `workflow_dispatch` can run on any branch, so it still waits for the owner in `production-approval`. That environment keeps its required reviewer.
4. **Infra keeps its plan approval.** A change under `infra/` still waits in `infra-apply`, where the owner approves after reading the plan the apply will run. The plan on the PR can differ from the one at apply time.
5. **Safety after the deploy stays as it was:** a D1 restore point before migrating, the smoke test after promotion, and an automatic Worker rollback when the smoke test fails.

## Consequences

- (+) One approval per change. A merge reaches production in minutes, with nobody watching Actions.
- (+) The approval is checked by GitHub (Risk Gate) and again by Deploy, against the exact commit approved.
- (−) The approval on the PR is the last look before production. Approve only what you mean to ship.
- (−) A Worker rollback does not undo a D1 migration; migrations must stay backward compatible (`docs/runbooks/deploy.md`).

## Rollback

Revert this change. Push releases then wait in `production-approval` again for high-risk changes.
