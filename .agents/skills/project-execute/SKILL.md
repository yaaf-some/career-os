---
name: project-execute
description: "Execute one ready task folder: read TASK.md and CONTEXT.md only, branch feat/<slug>, work the done-when list, write check.md."
user-invocable: true
argument-hint: "[task folder, e.g. project/tasks/fit-shadow-run]"
---

# project-execute

## Preconditions

`TASK.md` and `CONTEXT.md` exist and the task is `ready` in `project/queue.json` (all `depends_on` have `passes: true`).

## Procedure

1. **Branch:** `feat/<slug>` from `main`. Never commit to `main`, never force-push.
2. **Load focused context — the whole point of the structure.** Read `TASK.md`, then `CONTEXT.md`, then
   only the files `CONTEXT.md` lists. Do not read `docs/` beyond what it names. Do not read other
   tasks. If you find yourself needing something outside `CONTEXT.md`, widen the contract deliberately
   (and say so) rather than wandering.
3. **Work the `Done when` list.** Each item ends with its check.
4. **Verify:** run the task's `Verify` command locally, plus the full checks for every surface
   touched (`AGENTS.md` rule 3). Then push and watch the PR's **CI Gate**: `gh pr checks <N> --watch`.
   A red gate is the real answer; read the failing job's log, fix, push again.
5. **Write the evidence:** `<folder>/check.md`, first line `pass` or `fail: <why>`, then the command output
   or manual steps and what you saw. A fail stops the work; do not proceed on a red check.
6. **Deviations:** if the work needs scope, acceptance criteria, or architecture to change, stop and record
   it in `TASK.md` under `## Deviations`. Align with the owner before continuing.
7. **Web work:** follow `docs/ui-contract.md` — it is enforced by tests.
8. **Hand off** to `project-verify-archive` when every item is checked.
