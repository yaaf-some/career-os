# Contract — fit-shadow-run

## Inputs

- `project/tasks/fit-shadow-run/TASK.md`
- `crates/api/AGENTS.md`
- `crates/api/src/fit/mod.rs`, `crates/api/src/fit/store.rs`, `crates/api/src/config.rs`

## May touch

- `crates/api/src/fit/run.rs`
- `crates/api/src/fit/mod.rs`

## Check

Run `Verify` + `cargo fmt --all --check` + `cargo clippy --all-targets --all-features -- -D warnings`, then write `check.md`.
