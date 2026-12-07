---
name: project-handoff
description: "Sync project/queue.json and project/INDEX.md with real disk/git/PR state at session end."
user-invocable: true
argument-hint: "[optional note on where you are pausing]"
---

# project-handoff

`project/queue.json` + `project/INDEX.md` are what a cold session reads after `AGENTS.md`. Facts on disk beat memory.

## Procedure

1. **Check reality:** `git status -sb`, `git branch --show-current`, open PRs (`gh pr list`), and `project/queue.json`.
2. **Update `project/queue.json`:**
   - Flip `passes: true` and `status: "done"` only for tasks whose `check.md` says `pass` and whose PR merged.
   - Promote any task whose `depends_on` all have `passes: true` from `"blocked"` to `"ready"`.
3. **Update `project/INDEX.md`** if the **Ready now** list changed (keep it under 35 lines).
4. **Do not stuff knowledge here.** Durable decisions go to `docs/adr/`; subsystem docs to `docs/system/`; procedures to skills.
5. **Report** what is in flight, what is ready next, and any uncommitted work in a few lines.
