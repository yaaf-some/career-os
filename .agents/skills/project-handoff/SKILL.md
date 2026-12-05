---
name: project-handoff
description: "Compress the session into project/STATE.md (<40 lines): current phase, in-flight tickets, the next concrete step, and only the gotchas still true."
user-invocable: true
argument-hint: "[optional note on where you are pausing]"
---

# project-handoff

`STATE.md` is what a cold session reads second, after `AGENTS.md`. It is a snapshot, not a log.

## Procedure

1. **Read** the current `project/STATE.md`, `git status -sb`, `git branch --show-current`, and list
   `project/tickets/*/` (open work) — never `project/archive/`.
2. **Rewrite it in place**, under 40 lines:
   - `Last updated` + branch.
   - **Current phase** — one paragraph, which phase of the roadmap and what it means right now.
   - **In flight** — ticket IDs with one line each, including uncommitted work (say which files).
   - **Next** — the next three steps, in order, concrete.
   - **Standing gotchas** — only the ones still true. Prune resolved ones; a stale gotcha costs more than a missing one.
3. **Do not stuff knowledge here.** A durable decision goes to `docs/adr/`; a word goes to
   `docs/glossary.md`; a procedure goes to a skill; the plan goes to `project/ROADMAP.md`.
4. **Report** the new state in a few lines so the next session starts cold without re-reading the session.
