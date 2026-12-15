# ADR-043: The public Demo is a separate site with no sign-in

- **Status:** accepted 2026-12-15; not built
- **Builds on:** `docs/trust.md`, ADR-029

## Context
The Owner wants Visitors to try the World, and every route of the app requires a verified Access
assertion (`AGENTS.md` rule 7).

## Decision
The Demo is a separate deployment on its own hostname: static files and made-up data held in the
browser. It has no database, no AI binding, no secret and no sign-in. The app's rule is unchanged.

The alternatives were a demo role inside the app (one mistake exposes real data) and a second backend
with its own database (shows more, but must be defended and can drain the free allowances).

## Consequences
- `trust.md`'s "no unprotected second hostname" must name the Demo as the one public surface, and why
  it holds nothing to protect.
- The web client needs a data source that can be swapped for the in-browser one.
- The Demo does not exercise the Worker; the security work is shown by an in-world page and the repo.
