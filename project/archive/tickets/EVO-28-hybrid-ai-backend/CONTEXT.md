# Contract — EVO-28

## Inputs
- `project/tickets/EVO-28-hybrid-ai-backend/TICKET.md`
- `docs/architecture.md` § Local AI
- `docs/adr/ADR-002-ai-bridge-cli-isolation.md`, `docs/adr/ADR-007-local-only-ai.md`
- `web/src/features/ai/` (the UI that already exists)

## May touch
- `crates/api/src/ai/**`, `crates/api/src/routes/ai.rs`, `crates/api/src/config.rs`, `crates/ai-bridge/**` (delete), `web/src/features/ai/**`, `deploy/launchd/**`, `docs/**`

## Check
```bash
cargo test -p career-os-api ai && npm test
```
`pass` = a provider switch changes what runs, the bridge is gone, an ADR supersedes 002 and 007.
