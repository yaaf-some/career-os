# Contract — rust-scanner-cutover

## Inputs

- `project/tasks/rust-scanner-cutover/TASK.md`
- `crates/api/AGENTS.md`, `scanner/AGENTS.md`

## May touch

- `crates/api/src/`, `scanner/`, `docker-compose.yml`

## Check

Run `Verify` + `cargo fmt --all --check` + `cargo clippy --all-targets --all-features -- -D warnings` + `docker compose config -q`, then write `check.md`.
