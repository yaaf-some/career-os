# Docs index

`docs/` is the factory: stable reference that does not change per run. Work in progress lives in `project/`.

## I am about to…

| Change | Read |
|---|---|
| Behaviour in the API | `docs/architecture.md` (§ Components, § Network & Storage) + `docs/trust.md` §3 |
| Anything in the UI | `docs/ui-contract.md`, then `docs/design/` |
| Discovery, scanning or fetching | `docs/architecture.md` § Discovery + `project/tickets/EVO-18-discovery/` |
| An AI call, prompt or model choice | `docs/architecture.md` § Local AI + `docs/adr/ADR-007-local-only-ai.md` |
| Auth, onboarding or secrets | `docs/architecture.md` § Single-User Auth + `docs/adr/ADR-013-onboarding-and-secrets.md` |
| Mail, calendar or alerts | `docs/architecture.md` § Mail & CalDAV, § Alerts + ADR-011, ADR-012 |
| Deploy, CI or backups | `docs/architecture.md` § Deployment + `AGENTS.md` rule 5 |
| Add a dependency | `AGENTS.md` rule 7 + `docs/trust.md` §6 |
| Record a decision | New `docs/adr/ADR-NNN-<slug>.md` |
| Learn a word | `docs/glossary.md` |

## Layout

- `charter.md` — mission, principles, non-goals. The one file to read first.
- `architecture.md` — how the system fits together. Being split into `docs/system/` by subsystem; until then it is the whole map.
- `ui-contract.md` — the UI rules every web change is held to, enforced by `web/src/__tests__/uiContract.test.ts`.
- `trust.md` — the trust boundary: what is data, what is instruction, what may be written where.
- `glossary.md` — agreed vocabulary (Today, New, Saved, Profile, stages, Fit parts).
- `design/` — the visual direction and view patterns behind the contract.
- `adr/` — append-only decision record. Never rewrite an ADR; supersede it with a new one.
- `archive/` — superseded blueprints, the 2026-11 roadmap, and shipped change folders. History only; nothing here is current truth.
