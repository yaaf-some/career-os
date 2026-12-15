# Documentation Index (`docs/`)

## Job
Level 3 deep technical documentation — read on demand only when routed from `AGENTS.md` or a domain `CONTEXT.md`.

## Read Scope (By Topic)
- **Live state:** `docs/status.md`
- **System & security:** `docs/charter.md`, `docs/architecture.md`, `docs/trust.md`, `docs/costs.md`, `docs/glossary.md`, `docs/agent-metrics.md`
- **Design & UI:** `docs/ui-contract.md`, `docs/design/waterline-spec.md`, `docs/design/README.md`
- **Decisions (ADRs):** `docs/adr/` (`ADR-017`–`046` active; `docs/adr/archive/` holds superseded `ADR-001`–`016`)
- **Operations:** `docs/runbooks/README.md` (deploy, infra, secrets, cloud-sessions, change-control, tailoring, discovery, free-plan, golden-set, widget)
- **Research:** `docs/research/` (the one-time import of the earlier app's data: `docs/runbooks/import.md`)

## Invariants
- Zero PII, zero real hostnames/emails, zero live tokens or secrets (`AGENTS.md` rule 1).
- Update docs in the same PR whenever behavior, architecture, costs, or operational workflows change.
