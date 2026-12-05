---
name: project-execute
description: "Execute one approved ticket folder: read TICKET.md and CONTEXT.md only, branch feat/<id>-<slug>, work the done-when list, write evidence/check.md."
user-invocable: true
argument-hint: "[ticket folder, e.g. project/tickets/EVO-08-rust-scanner-cutover]"
---

# project-execute

## Preconditions

`TICKET.md` and `CONTEXT.md` exist and the owner has approved. If there is a `plan.md`, it is approved too.

## Procedure

1. **Branch:** `feat/<id>-<slug>` from `main`. Never commit to `main`, never force-push.
2. **Load focused context — the whole point of the structure.** Read `TICKET.md`, then `CONTEXT.md`, then
   only the files `CONTEXT.md` lists. Do not read `docs/` beyond the one doc it names. Do not read other
   tickets. If you find yourself needing something outside `CONTEXT.md`, that is a signal to widen the
   contract deliberately (and say so), not to wander.
3. **Work the `Done when` list** (or `plan.md` in order). Each item ends with its check.
4. **Verify:** run the ticket's `Verify` command locally, plus the full checks for every surface
   touched (`AGENTS.md` rule 3). Then push and watch the PR's **CI Gate**: `gh pr checks <N> --watch`.
   A red gate is the real answer; read the failing job's log, fix, push again.
5. **Write the evidence:** `evidence/check.md`, first line `pass` or `fail: <why>`, then the command output
   or the manual steps and what you saw. A fail stops the work; do not proceed on a red check.
6. **Deviations:** if the work needs scope, acceptance criteria or architecture to change, stop and record
   it in `TICKET.md` under `## Deviations`. Align with the owner before continuing.
7. **Web work:** consult the Modern Web Guidance guides the ticket names, and end the PR body with a
   `### Modern Web Guidance` section. Follow `docs/ui-contract.md` — it is enforced by tests.
8. **Hand off** to `project-verify-archive` when every item is checked.
