# Project Index

Work is organized as single-PR slices under `project/tasks/<slug>/`, following ICM (layered contracts) + Anthropic harness state (`queue.json`) + scoped `AGENTS.md`.

## Source of truth

- **Live queue & pass/fail state:** `project/queue.json` (plus the `career-os` Kanban board for active worker runs).
- **Task contract:** `project/tasks/<slug>/TASK.md` + `CONTEXT.md` + `check.md`.
- **New task template:** copy `project/_template/` to `project/tasks/<slug>/` and add an entry to `project/queue.json`.
- **Retired legacy-era specs & tickets:** `project/archive/` (history only — never load into active task context).

## Ready now

- `ai-discovery` — store fetched posting text and discovery hits behind the Rust posting guard
- `ai-bench-routing` — frozen golden set & local model routing bench
