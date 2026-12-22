# ADR-052: The written rules and the roadmap merge on CI

- **Status:** accepted when the owner approves the pull request that adds it.
- **Amends:** ADR-040's CODEOWNERS list.

## Context

Routine rule and roadmap edits waited for the owner's approval, and a push after approval dropped it. The owner asked for routine work to stop landing as approvals.

## Decision

`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `REVIEW.md`, `docs/studio/ROADMAP.md` and `docs/studio/OPERATING-MODEL.md` leave `.github/CODEOWNERS`. Workflows, Worker trust files, migrations, `docs/trust.md`, `package.json`, hooks, agent settings, `.codex/`, `scripts/check.sh` and the acceptance tests stay. Stale-approval dismissal stays on.

## Consequences

- (+) No approval for rule or roadmap edits.
- (-) An agent that is wrong, or misled by text it read, can change its own written rules or the plan without the owner seeing. Cloud threads run no hooks, so for them those rules are the only limit on what software does not enforce.
- To undo: put the lines back in `.github/CODEOWNERS`.
