# Stage 03: Verify & Report (`03_verify/`)

## Job
Prove the exact candidate locally and return evidence. Verification does not publish or release anything.

## Read Scope
- `AGENTS.md` rules 3 and 4

## Process
1. Run `bash scripts/check.sh` and the other gates from rule 3 for the touched domains. For anything visible, run the `verify` skill and look at the screenshots.
2. Report the base and exact candidate SHA (or identify an uncommitted diff), exact checks and outcomes, any unverified behavior, and whether a release could affect production. A skipped or failing required check leaves the candidate pending, not verified.
3. Publishing: for a task in an active stage of `docs/studio/ROADMAP.md`, continue with the loop (draft PR through Agent PR, fresh review, ready) as in `docs/studio/OPERATING-MODEL.md`. For anything else, stop with the local candidate until the owner approves publishing it, then follow the [GitHub runbook](../../../docs/runbooks/cloud-sessions.md#publish-an-approved-candidate).

## Verification Gate
Required local checks passed on the reported candidate, or each blocker was identified. Report GitHub CI as not run for a local-only candidate.
