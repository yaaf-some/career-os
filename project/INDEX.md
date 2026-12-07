# Project Index

Work is organized as single-PR slices under `project/tasks/<slug>/`, following ICM (layered contracts) + Anthropic harness state (`queue.json`) + scoped `AGENTS.md`.

## Source of truth

- **Live queue & pass/fail state:** `project/queue.json` (plus the `career-os` Kanban board for active worker runs).
- **Task contract:** `project/tasks/<slug>/TASK.md` + `CONTEXT.md` + `check.md`.
- **New task template:** copy `project/_template/` to `project/tasks/<slug>/` and add an entry to `project/queue.json`.
- **Retired EVO-era specs & tickets:** `project/archive/` (history only — never load into active task context).

## Ready now

- `fit-shadow-run` — run `fit::assess()` in shadow mode on new jobs (`crates/api/src/fit/run.rs`)
- `fit-bench` — agreement & stability metrics in `ai-bench`
- `tailnet-edge` — native tailnet TLS & loopback-only port
- `ai-bench-routing` — frozen golden set & local model routing bench
- `google-teardown` — remove remaining `google` references in Rust
