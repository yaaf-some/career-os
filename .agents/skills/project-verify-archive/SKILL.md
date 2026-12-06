---
name: project-verify-archive
description: "Verify a finished ticket against its done-when list, sync the docs it affected, archive the folder, and update ROADMAP.md and STATE.md."
user-invocable: true
argument-hint: "[ticket folder]"
---

# project-verify-archive

## Procedure

1. **Verify.** Every `Done when` item, plus the ticket's `Verify` command and the full checks for the
   surfaces touched. Record exact output in `evidence/check.md`. Never archive on a red check.
2. **Sync the docs it affected.** Whatever `TICKET.md` lists under `Where it lives` that is documentation:
   `docs/system/<file>` for the subsystem changed, `docs/trust.md`, `docs/glossary.md`, `docs/ui-contract.md`. If the ticket made a
   durable decision, add `docs/adr/ADR-NNN-<slug>.md` — never rewrite an existing ADR.
3. **Archive the folder.** `git mv project/tickets/<id>-<slug> project/archive/tickets/<id>-<slug>`.
   The spec, plan and evidence travel with it.
4. **Update the two catalogs, briefly.**
   - `project/ROADMAP.md`: tick the ticket, or move it to the cut list with a one-line reason.
   - `project/STATE.md`: what changed, what is next. Keep it under 40 lines — compress, don't append.
5. **PR.** Reference `<ID>` in the title and body. Summarise what was verified and which docs moved.
   The **CI Gate** must be green on the head commit; merge with `gh pr merge <N> --squash` (or the
   `automerge` label inside an approved plan). Stop for the owner on anything outside the plan.
