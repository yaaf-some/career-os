# Contract — EVO-20

## Inputs
- `project/tickets/EVO-20-candidate-interview/TICKET.md`
- `docs/architecture.md` § Local AI
- `crates/api/src/profile/` (facts, targets)
- `docs/trust.md` §4 (grounding rules)

## May touch
- `crates/api/src/profile/**`, `web/src/features/profile/**`, `crates/api/src/routes/profile_docs/**`, `docs/**`

## Check
```bash
cargo test -p career-os-api profile
```
`pass` = facts stored with IDs, each one owner-approved, targets retuned, rerun recorded in `evidence/`.
