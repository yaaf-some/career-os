# Contract — EVO-11

## Inputs
- `project/tickets/EVO-11-fit-gates-rubric/TICKET.md`
- `docs/architecture.md` § Local AI, § Discovery
- `crates/api/src/profile/mod.rs` (the existing weights)
- `crates/api/src/ai/facts.rs`

## May touch
- `crates/api/src/profile/**`, `crates/api/src/ai/facts.rs`, `crates/api/src/routes/jobs.rs`, `web/src/features/job/**`, `crates/api/migrations/**`

## Check
```bash
cargo test -p career-os-api profile && cargo test -p career-os-api ai::facts
```
`pass` = tests green, migration applied, gate drop rates recorded under `evidence/`.
