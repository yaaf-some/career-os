---
name: project-propose
description: "Turn an idea into a single-PR task folder: copy project/_template/, fill TASK.md + CONTEXT.md, register in queue.json, then stop for owner approval."
user-invocable: true
argument-hint: "[task slug or short description]"
---

# project-propose

A task is a folder under `project/tasks/<slug>/`. One folder = one shippable PR slice.

## Procedure

1. **Read the catalog, not the repo.** `project/INDEX.md`, `project/queue.json`, and only the `docs/`
   files the change touches (`docs/INDEX.md` tells you which).
2. **Check for an existing task.** If `project/tasks/<slug>/` or a matching `id` in `project/queue.json`
   exists, extend it rather than duplicating.
3. **Ground it in code.** Read the exact files the change touches. Never write a `TASK.md` from memory.
4. **Copy the template:** `cp -R project/_template project/tasks/<slug>`.
   - `TASK.md`: why (2–3 sentences), done-when (observable outcomes), verify (one exact command).
   - `CONTEXT.md`: exact inputs it may read (stay under ~8k tokens), paths it may touch, and the check.
   - If the idea needs multiple PRs, split it into chained slices with `depends_on` in `project/queue.json`.
5. **Ask, if a decision is unclear.** One question at a time, with a recommended option. Decisions that
   cost money, touch keys, or change the live deploy are the owner's, always.
6. **Stop.** Present the task in a few lines. Do not write code until the owner approves.
