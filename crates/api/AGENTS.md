# crates/api (career-os-api)

Rust API: serves the PWA and `/api/*`, owns the SQLite state, runs the scheduler and the local AI harness. Root rules are in `../../AGENTS.md`. Subsystem facts are in `../../docs/system/`; this file holds only the map and the checks.

## Checks (what CI runs)

Run from the repo root. Heavy runs go through the queue: `scripts/queue.sh <cmd>`.

- `cargo fmt --all --check`
- `cargo clippy --all-targets --all-features -- -D warnings`
- `cargo test --locked`
- `cargo audit` runs in CI only.

Source: `.github/workflows/ci.yml` (jobs `rust-lint`, `rust-test`). The workspace is `crates/api` and `crates/ai-bridge`.

## Module map (`src/`)

- `main.rs`: the binary. Serves, plus host commands: `--list-dbs`, `--backup-stdout`, `--scan-shadow`, `--discovery-dry-run`, `--reset-setup`, `--set-caldav`.
- `lib.rs`: `build_router`, the module list, the router wiring.
- `state.rs`: `AppState`, the shared handle (pool, config, live integrations).
- `config.rs`: env vars parsed into typed config, with a test table of bad values.
- `db.rs`: pool setup, `backup_into`, id and time helpers.
- `error.rs`: `AppError` and the JSON error shape.
- `crypto.rs`: `TokenCipher`, AES-GCM for sealed values.
- `secrets.rs`: `SecretStore`, where the key for in-app secrets comes from (EVO-29).
- `account.rs`: owner account, passkeys and unlock sessions (EVO-29).
- `middleware/`: security headers, Tailscale login check, CSRF check, unlock extractor.
- `routes/`: HTTP handlers, one module per area. Each registers its own routes and OpenAPI paths.
- `openapi.rs`: the OpenAPI spec, served at `/api/openapi.json`.
- `ai/`: local-only AI (ADR-007). `engine.rs` is the one seam (`ai_complete`). `local.rs` is the Ollama client. `mock.rs` serves demo mode and tests.
- `fit/`: the fit engine (EVO-11): settings, config, gates, rubric, store, fixtures.
- `profile/`: profile files under `DATA_DIR/profile` (`store.rs`), YAML rules, scanner defaults.
- `targets/`: shared title, level and place classifiers (`classify.rs`).
- `scanner/`: in-process Rust scanner (ADR-006). Not yet the scan path (EVO-08). `shadow.rs` is the compare command.
- `discovery/`: AI-led discovery (EVO-18): policy, filter, sources, store, nightly `runner.rs`.
- `integrations/`: outbound clients: `caldav/`, `imap.rs`, `smtp.rs`, `web_push.rs`, `live.rs` (in-app settings over `.env`), `scanner.rs` (ingest types, URL keys).
- `sync/`: mail (`imap.rs`) and CalDAV (`caldav.rs`) sync, and `link.rs` linking.
- `alerts.rs`: alert preferences and Web Push dispatch (EVO-27a).
- `digest.rs`: the owner's daily digest (EVO-27a).
- `onboarding/`: setup helpers: detect mail settings, probe hosts, test CalDAV (EVO-29).
- `scheduler.rs`: background loops: mail and CalDAV sync, alerts (5 min), hourly scoring, daily digest, nightly discovery, 3-day ATS scan.

## Watch out for

- **`fit::assess()` has no caller yet.** Nothing calls it: no route, scheduler or store (`fit/mod.rs` says so). Its only callers are tests. Do not wire it in outside the EVO-11 plan.
- **The Node sidecar still serves job scans and description fetches** until EVO-08 (`SCANNER_URL`, `routes/sources.rs`, `routes/descriptions.rs`).
- **Migrations** are `migrations/NNNN_*.sql`. The newest is `0018_fit_facts.sql`.
- **Linear is gone (EVO-24).** `linear_issue_id` is left over in the schema; there is no client.
- **Data versus instructions:** postings, mail and fetched pages are untrusted. See `../../docs/trust.md`.

## Where to read more

- Subsystem map: `../../docs/system/README.md`
- Decisions: `../../docs/adr/`
