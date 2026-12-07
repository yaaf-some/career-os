---
name: project-delegate
description: "Decide whether a task goes to a worker, split it, or keep it, and write the card a worker needs. Use before handing any work to a subagent or kanban worker."
user-invocable: true
argument-hint: "[task folder or goal to delegate]"
---

# project-delegate

The lead model is for architecture, routing, and review. Anything with a tight contract goes to a worker (`kanban` or `delegate_task`), and anything that breaks a smaller model's limits is split or kept.

## Procedure

1. **Check the gates first.** If the task has an owner gate, it does not go to a worker, whatever its size:
   - running the app on the host, or the live deploy (`scripts/deploy.sh`, `deploy/`)
   - `.env`, keys, secrets
   - deletions, moving or removing files or folders
   - money, personal data, sending mail
   - golden-set sign-off (the fit set and its labels)
   - anything that pushes to or merges into `main` or edits `AGENTS.md`
   Keep these with the owner or the lead. Use `clarify` if you are not sure.
2. **Size it.** Delegate only when all of these hold:
   - about 3–5 files, or one module (`crates/api/src/<module>/`, `web/src/features/<screen>/`, `scanner/src/<area>/`)
   - a Verify command you can run from the repo root and that exits 0 on success
   - no owner gate
   - the behaviour is already written down (`TASK.md` + `CONTEXT.md`, an ADR, or the code itself)
3. **Split when it is bigger.** A task that fails step 2 becomes several slices in `project/tasks/<slug>/`, chained with `depends_on` in `project/queue.json` and `parents` on `kanban_create`.
4. **Keep it when it is design.** Choosing a model, a schema, a UI layout, or a rule is not worker card work. Write the decision up (an ADR or `TASK.md`) and then delegate the build.
5. **Write the card.** Paste the tight contract into `kanban_create` or `delegate_task` referencing `project/tasks/<slug>/`.
6. **Read it back as the worker.** Could a worker who has never seen the repo run it without asking one question? If not, add the missing fact.

## Card template

```
# Card: <short title>

Task: project/tasks/<slug>/ (TASK.md, CONTEXT.md)
Goal: <one sentence: what is true when this is done>

Read first:
- <nearest AGENTS.md, e.g. crates/api/AGENTS.md>
- <one docs/system/ file or ADR if needed>

Files to touch (only these, about 3–5):
- <path>

Steps:
1. <concrete step>
2. <concrete step>

Tests to ship with it:
- <test file and what it asserts>

Verify (run from the repo root, must exit 0):
  <exact command>

Done when:
- <observable result>
- <folder>/check.md written with pass

Out of scope:
- <what not to change, including nearby files>

Owner gates in this card: none
```

## Rules for the card

- Every path is real. Check it with `git ls-files` before you write it down.
- Name one Verify command. If the Verify needs heavy checks, wrap it in `scripts/queue.sh`.
- Say what is out of scope. Workers widen scope when a card is silent.
- Put facts in the card that the worker cannot see: the function name, the env var, the decision. Do not make the worker rediscover them.
- A card never asks the worker to decide something. If a decision is needed, it is a question for the owner, not a step.

## Handing it over

Send the card with `completion_contract: "yaaf-some/career-os"` for code PRs (or `"local-only"` for docs/research). When the worker reports, check its PR diff, `CI Gate` status, and `<folder>/check.md` before calling it done.
