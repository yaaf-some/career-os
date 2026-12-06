---
name: project-delegate
description: "Decide whether a task goes to a haiku-tier worker, split it, or keep it, and write the card a worker needs. Use before handing any work to haiku-worker."
user-invocable: true
argument-hint: "[ticket or task to delegate]"
---

# project-delegate

Workers run on the haiku tier (`.claude/agents/haiku-worker.md`). They do one small thing well and stop when it is unclear. Your job is to decide whether a task fits that, and if it does, to write a card so tight that the worker can't guess.

## Procedure

1. **Check the gates first.** If the task has an owner gate, it does not go to a worker, whatever its size:
   - running the app on the host, or the live deploy (`scripts/deploy.sh`, `deploy/`)
   - `.env`, keys, secrets
   - deletions, moving or removing files or folders
   - money, personal data, sending mail
   - golden-set sign-off (the fit set and its labels)
   - anything that pushes to or merges into `main`
   Keep these with the owner or the lead. Use `clarify` if you are not sure.
2. **Size it.** Delegate only when all of these hold:
   - about 3 files, or one module (`crates/api/src/<module>/`, `web/src/features/<screen>/`, `scanner/src/<area>/`)
   - a Verify command you can run from the repo root and that exits 0 on success
   - no owner gate
   - the behaviour is already written down (a ticket `spec.md`, an ADR, or the code itself)
3. **Split when it is bigger.** A task that fails step 2 becomes several cards, each passing it. Split by module or by file, not by step of a process. Give each card a clear order: a card that depends on another says so.
4. **Keep it when it is design.** Choosing a model, a schema, a UI layout, or a rule is not card work. Write the decision up (an ADR or a spec) and then delegate the build.
5. **Write the card.** Use the template below. Save it in the ticket folder as `cards/<NN>-<slug>.md`, or paste it into the delegation prompt.
6. **Read it back as the worker.** Could a worker who has never seen the repo run it without asking one question? If not, add the missing fact.

## Card template

```
# Card: <short title>

Ticket: project/tickets/<ID>/ (TICKET.md, CONTEXT.md)
Goal: <one sentence: what is true when this is done>

Read first:
- <nearest AGENTS.md, e.g. crates/api/AGENTS.md>
- <the docs/system/ file, or the ADR, that names the behaviour>

Files to touch (only these, about 3):
- <path>
- <path>

Steps:
1. <concrete step>
2. <concrete step>

Tests to ship with it:
- <test file and what it asserts>

Verify (run from the repo root, must exit 0):
  <exact command, e.g. scripts/queue.sh cargo test --locked -p career-os-api discovery>

Done when:
- <observable result>
- evidence/check.md written in the ticket folder

Out of scope:
- <what not to change, including nearby files>

Owner gates in this card: none
```

## Rules for the card

- Every path is real. Check it with `git ls-files` before you write it down.
- Name one Verify command. If the Verify needs heavy checks, wrap it in `scripts/queue.sh`.
- Say what is out of scope. Workers widen scope when a card is silent.
- Put facts in the card that the worker cannot see: the function name, the env var, the ticket decision. Do not make the worker rediscover them.
- A card never asks the worker to decide something. If a decision is needed, it is a question for the owner, not a step.

## Handing it over

Send the card to `haiku-worker` with the ticket folder path. When the worker reports, check its `evidence/check.md` and run the Verify command yourself before you call the card done. A worker's report is not proof.
