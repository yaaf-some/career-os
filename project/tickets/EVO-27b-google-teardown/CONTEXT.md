# Contract — EVO-27b

## Inputs
- `project/tickets/EVO-27b-google-teardown/TICKET.md`
- `docs/trust.md` §2 Secret & PII Hygiene
- `docs/adr/ADR-013-onboarding-and-secrets.md`
- `crates/api/src/routes/auth.rs` (the remaining paths)

## May touch
- `crates/api/src/**`, `.env.example`, `README.md`, `docs/**`

## Check
```bash
grep -rni "google" crates/api/src --include=*.rs && cargo test
```
`pass` = no live Google code path, suite green, docs updated.
