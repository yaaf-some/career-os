# Documentation Index (`docs/`)

## Job
Level 3 deep technical documentation — read on demand only when routed from `AGENTS.md` or a domain `CONTEXT.md`.

## Read Scope (By Topic)
- **Live state:** `docs/status.md`
- **System & security:** `docs/charter.md`, `docs/architecture.md`, `docs/trust.md`, `docs/costs.md`, `docs/glossary.md`, `docs/agent-metrics.md`
- **Design & UI:** `docs/ui-contract.md`, `docs/design/waterline-spec.md`, `docs/design/README.md` (`docs/design/archive/` is historical)
- **Decisions (ADRs):** `docs/adr/` (`ADR-017`–`039` active; `docs/adr/archive/` holds superseded `ADR-001`–`016`)
- **Operations:** `docs/runbooks/README.md` (deploy, infra, secrets, cloud-sessions, change-control, tailoring, discovery, free-plan, golden-set, job-alerts, widget, reviewer-agent)
- **Research & imports:** `docs/research/`, `docs/import-plan-icloud-career.md`

## Invariants
- Zero PII, zero real hostnames/emails, zero live tokens or secrets (`AGENTS.md` rule 1).
- Update docs in the same PR whenever behavior, architecture, costs, or operational workflows change.
