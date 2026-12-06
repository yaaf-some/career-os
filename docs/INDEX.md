# Docs index

`docs/` is the factory: stable reference that does not change per run. Work in progress lives in `project/`.

## I am about to…

| Change | Read |
|---|---|
| Behaviour in the API | `docs/system/topology.md` (components, network) + `docs/trust.md` §3 |
| Anything in the UI | `docs/ui-contract.md`, then `docs/design/` and `docs/system/web.md` |
| Discovery | `docs/system/discovery.md` + `project/tickets/EVO-18-discovery/` |
| Job scanning or fetching | `docs/system/scanner.md` |
| An AI call, prompt or model choice | `docs/system/ai-and-fit.md` + `docs/adr/ADR-007-local-only-ai.md` |
| Auth, onboarding or secrets | `docs/system/auth-and-secrets.md` + `docs/adr/ADR-013-onboarding-and-secrets.md` |
| Where data lives | `docs/system/data-and-storage.md` |
| Mail, calendar or alerts | `docs/system/mail-calendar-alerts.md` + ADR-011, ADR-012 |
| Deploy, CI or backups | `docs/system/deploy-and-edge.md` + `AGENTS.md` rule 5 |
| Add a dependency | `AGENTS.md` rule 7 + `docs/trust.md` §6 |
| Record a decision | New `docs/adr/ADR-NNN-<slug>.md` |
| Learn a word | `docs/glossary.md` |

## Layout

- `charter.md` — mission, principles, non-goals. The one file to read first.
- `system/` — how the system fits together, one file per subsystem. Start at `system/README.md`. `architecture.md` is a pointer to it.
- `ui-contract.md` — the UI rules every web change is held to, enforced by `web/src/__tests__/uiContract.test.ts`.
- `trust.md` — the trust boundary: what is data, what is instruction, what may be written where.
- `glossary.md` — agreed vocabulary (Today, New, Saved, Profile, stages, Fit parts).
- `design/` — the visual direction and view patterns behind the contract.
- `adr/` — append-only decision record. Never rewrite an ADR; supersede it with a new one.
- `archive/` — superseded blueprints, the 2026-11 roadmap, and shipped change folders. History only; nothing here is current truth.
