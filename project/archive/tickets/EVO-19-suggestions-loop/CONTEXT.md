# Contract — EVO-19

## Inputs
- `project/tickets/EVO-19-suggestions-loop/TICKET.md`
- `docs/architecture.md` § Discovery
- `crates/api/src/discovery/store.rs` (the table and expiry rules)

## May touch
- `crates/api/src/discovery/**`, `web/src/features/sources/**`, `crates/api/src/scheduler.rs`, `docs/**`

## Check
```bash
cargo test -p career-os-api discovery
```
`pass` = a seeded run writes a proposal with reasons, and approval changes the targets file reversibly.
