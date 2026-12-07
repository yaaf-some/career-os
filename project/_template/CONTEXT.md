# Contract — <slug>

Read only what this slice needs (stay under ~8k tokens).

## Inputs

- `project/tasks/<slug>/TASK.md`
- `<surface/AGENTS.md>`
- `<exact source paths>`

## May touch

- `<exact paths or module globs>`

## Check

Run the `Verify` command in `TASK.md` plus `AGENTS.md` rule 3 checks for touched surfaces, then write `check.md`.
