# Contract — fit-scheduler

## Inputs

- `project/tasks/fit-scheduler/TASK.md`
- `crates/api/AGENTS.md`
- `crates/api/src/fit/run.rs`, `crates/api/src/fit/store.rs`

## May touch

- `crates/api/src/fit/`
- `crates/api/src/scheduler/` (or scheduler module)

## Check

Run `Verify` + `cargo fmt --all --check` + `cargo clippy --all-targets --all-features -- -D warnings`, then write `check.md`.
