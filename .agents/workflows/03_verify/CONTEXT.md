# Stage 03: Verify & Report (`03_verify/`)

## Job
Prove the exact candidate locally and return evidence. Verification does not publish or release anything.

## Read Scope
- `AGENTS.md` rules 3 and 4

## Process
1. Run the required verification gates from rule 3 and the touched domains. Verify the user-facing entry point where applicable.
2. Report the base and exact candidate SHA (or identify an uncommitted diff), exact checks and outcomes, any unverified behavior, and whether a release could affect production. A skipped or failing required check leaves the candidate pending, not verified.
3. Stop with the local candidate. Do not push, open a PR, or change draft status as part of verification. If the owner separately approves publishing this exact candidate and specifies draft or ready, follow the [GitHub runbook](../../../docs/runbooks/cloud-sessions.md#publish-an-approved-candidate).

## Verification Gate
Required local checks passed on the reported candidate, or each blocker was identified. Report GitHub CI as not run for a local-only candidate.
