# Contract — EVO-10c

## Inputs
- `project/tickets/EVO-10c-ai-bench-routing/TICKET.md`
- `docs/architecture.md` § Local AI
- `docs/adr/ADR-007-local-only-ai.md`
- `crates/api/src/ai/` (engine, tasks, prompts)

## May touch
- `crates/api/src/ai/**`, `crates/api/src/config.rs`, `crates/ai-bench/**` (new), `docs/**`

## Check
```bash
cargo run -p ai-bench -- --golden "$DATA_DIR/bench" --tasks all
```
`pass` = a full table printed, evidence saved under `evidence/`, routing reads it.
