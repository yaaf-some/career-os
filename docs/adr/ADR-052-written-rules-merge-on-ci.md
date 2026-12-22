# ADR-052: The written rules and the roadmap merge on CI

- **Status:** accepted when the owner approves the pull request that adds it.
- **Amends:** ADR-040's CODEOWNERS list.

## Context

Routine rule and roadmap edits waited for the owner's approval, and a push after approval dropped it. The owner asked for routine work to stop landing as approvals.

## Decision

`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `docs/studio/ROADMAP.md` and `docs/studio/OPERATING-MODEL.md` leave `.github/CODEOWNERS`. `REVIEW.md` stays, because it is the bar for the review that replaces the owner on everything else. Workflows, Worker trust files, migrations, `docs/trust.md`, `package.json`, hooks, agent settings, `.codex/`, `scripts/check.sh` and the acceptance tests stay too. Stale-approval dismissal stays on.

## Consequences

- (+) No approval for rule or roadmap edits.
- (-) An agent that is wrong, or misled by text it read, can change its written rules (the hand-merge exception and the review summary in `AGENTS.md` included) without the owner seeing. Cloud threads run no hooks, so for them those rules are the only limit on what software does not enforce.
- (-) `scripts/loop.sh` runs the next roadmap row unattended on the owner's Mac. A new row no longer needs the owner's review; "get a yes first" is an instruction, not a check.
- Not changed here: cloud sessions use the owner's GitHub account (`docs/trust.md`), and nothing tested shows they are stopped from approving an agent PR.
- To undo: put the lines back in `.github/CODEOWNERS`.
