# Contract — EVO-18

## Inputs
- `project/tickets/EVO-18-discovery/TICKET.md`
- `docs/architecture.md` § Discovery
- `docs/trust.md` §5 Discovery
- `crates/api/src/discovery/` (what already exists)

## May touch
- `crates/api/src/discovery/**`, `crates/api/src/scanner/http.rs`, `crates/api/src/routes/sources.rs`, `web/src/features/sources/**`, `docker-compose.yml`, `docs/**`

## Check
```bash
cargo test -p career-os-api discovery
```
`pass` = tests green plus a dry run recorded in `evidence/` with per-source counts.
