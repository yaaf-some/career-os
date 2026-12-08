# Check — rust-scanner-cutover

**Result:** pass

## Checks

- `cargo fmt --all --check` — pass (exit 0)
- `cargo clippy --all-targets --all-features -- -D warnings` — pass (exit 0)
- `cargo test --locked` — pass (exit 0; `career-os-ai-bridge`: 68 passed, 2 ignored; `career-os-api`: 610 passed; `ai_bench`: 11 passed; `local_smoke`: 1 ignored)
- `docker compose config -q` — pass (exit 0)
- `bash scripts/deploy.test.sh` — pass (exit 0, all assertions ok)
- `bash scripts/pii-scan.sh HEAD` — pass (exit 0)

## Notes

- ATS scans (`run_ats_scan`, scheduled + manual), description fetches/backfill, quick-add sanitization, and `add_filtered` now run in-process via `state.board_scanner` and `posting_guard::guard_posting`.
- Retired `scanner/`, `scanner.Dockerfile`, `crates/api/src/scanner/shadow.rs`, `SCANNER_URL` from `.env.example` / `docker-compose.yml`, and scanner jobs/references from CI/release/security-scan/deploy workflows.
