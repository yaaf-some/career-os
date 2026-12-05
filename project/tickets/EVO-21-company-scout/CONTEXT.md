# Contract — EVO-21

## Inputs
- `project/tickets/EVO-21-company-scout/TICKET.md`
- `docs/architecture.md` § Discovery
- `docs/trust.md` §5 Discovery, §4 Local AI
- `crates/api/src/discovery/policy.rs` (the fetch rules to reuse)

## May touch
- `crates/api/src/scout/**` (new), `crates/api/src/routes/jobs.rs`, `web/src/features/job/**`, `web/src/features/today/**`, `docs/**`

## Check
```bash
cargo test -p career-os-api scout
```
`pass` = every claim quoted and dated, ≤8 steps per run, no fetch outside the action list.
