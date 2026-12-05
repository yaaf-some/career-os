---
name: project-propose
description: "Turn an idea into a ticket folder: copy project/_template/, fill TICKET.md (and plan.md when it needs more than one session), then stop for owner approval before any code."
user-invocable: true
argument-hint: "[ticket id or short description]"
---

# project-propose

A ticket is a folder. This skill makes one.

## Procedure

1. **Read the catalog, not the repo.** `project/STATE.md`, `project/ROADMAP.md`, and only the `docs/`
   files the ticket touches (`docs/INDEX.md` tells you which).
2. **Check for an existing ticket.** If `project/tickets/<ID>-<slug>/` exists, you are extending it, not
   proposing a new one. If the work is already in `project/ROADMAP.md` under a different ID, use that ID.
3. **Ground it in code.** Read the exact files the change touches. Never write a `TICKET.md` from memory.
4. **Copy the template:** `cp -R project/_template project/tickets/<ID>-<slug>`.
   - `TICKET.md`: why (three sentences), done-when (observable outcomes), where it lives (paths), verify
     (one command), notes.
   - `CONTEXT.md`: the exact inputs it may read, the paths it may touch, and the check. This is what keeps
     the next session inside 8k tokens.
   - `plan.md` only when it needs more than one session: ordered tasks, each with its own verify command.
5. **Ask, if a decision is unclear.** One question at a time, with a recommended option. Decisions that
   cost money, touch keys, or change the live deploy are the owner's, always.
6. **Stop.** Present the ticket in a few lines. Do not write code until the owner approves.
