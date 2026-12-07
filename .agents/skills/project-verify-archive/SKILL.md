---
name: project-verify-archive
description: "Verify a finished task against its done-when list, sync affected docs, flip queue.json passes=true, and archive the folder."
user-invocable: true
argument-hint: "[task folder, e.g. project/tasks/fit-shadow-run]"
---

# project-verify-archive

## Procedure

1. **Verify.** Every `Done when` item, plus the task's `Verify` command and the full checks for the
   surfaces touched. Record exact output in `<folder>/check.md` (`pass` on line 1). Never archive on a red check.
2. **Sync the docs it affected.** `docs/system/<file>` for the subsystem changed, `docs/trust.md`,
   `docs/glossary.md`, `docs/ui-contract.md`. If the task made a durable decision, add `docs/adr/ADR-NNN-<slug>.md`
   — never rewrite an existing ADR.
3. **Archive the folder.** `git mv project/tasks/<slug> project/archive/tasks/<slug>`.
   The contract and `check.md` travel with it.
4. **Update `project/queue.json` and `project/INDEX.md`:**
   - Set `"passes": true` and `"status": "done"` for `<slug>` in `project/queue.json`, and promote newly unblocked dependents to `"ready"`.
   - Refresh **Ready now** in `project/INDEX.md`.
5. **PR.** Reference `<slug>` in the title and body. Summarise what was verified and which docs moved.
   The **CI Gate** must be green on the head commit; merge with `gh pr merge <N> --squash`. Stop for the owner on anything outside the plan.
