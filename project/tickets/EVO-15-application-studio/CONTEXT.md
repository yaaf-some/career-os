# Contract — EVO-15

## Inputs
- `project/tickets/EVO-15-application-studio/TICKET.md`
- `docs/architecture.md` § Job Workspace & Live Docs Studio
- `docs/trust.md` §4 Local AI and its checks
- `crates/api/src/routes/tailor.rs`, `crates/api/src/ai/grounding.rs`

## May touch
- `crates/api/src/routes/tailor.rs`, `crates/api/src/ai/**`, `web/src/features/job/**`, `docs/**`

## Check
```bash
cargo test -p career-os-api tailor && npm test
```
`pass` = 403 for non-shortlisted jobs, every uncited claim flagged, version row written.
