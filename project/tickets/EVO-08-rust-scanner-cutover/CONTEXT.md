# Contract — EVO-08

## Inputs
- `project/tickets/EVO-08-rust-scanner-cutover/TICKET.md`
- `docs/architecture.md` § In-process scanner, § Discovery
- `docs/trust.md` §3 Untrusted External Content
- `crates/api/src/scanner/`, `crates/api/src/routes/descriptions.rs`

## May touch
- `crates/api/src/scanner/**`, `crates/api/src/integrations/**`, `crates/api/src/routes/descriptions.rs`
- `crates/api/src/discovery/**`, `scanner/**`, `scanner.Dockerfile`, `docker-compose.yml`, `scripts/**`, `docs/**`

## Check
```bash
cargo test -p career-os-api scanner && grep -rn "SCANNER_URL" crates/ docker-compose.yml
```
`pass` = scanner tests green, no `SCANNER_URL` anywhere, one full live scan completed.
