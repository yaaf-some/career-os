# EVO-31 plan

Each task ends with its verify command. Rust env: `PATH=/opt/homebrew/opt/rustup/bin:$PATH`, `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b`; run heavy checks through `scripts/queue.sh`.

## Spike (needs approval of spec.md)

- [ ] **S1. Read-only server behind a flag.** `crates/api/src/caldav_server/{mod,fs,auth}.rs`: config `CALDAV_SERVER` (default `radicale`), second listener, Basic auth (bcrypt, throttle), `/.well-known/caldav` redirect, principal and the two collections served from SQLite via `ics::render_*`, etag and ctag. Verify: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (PROPFIND/REPORT/GET tests with a fixture DB).
- [ ] **S2. Writes.** `PUT` (parse with `ics::parse_*`, field allow-list, size cap), `DELETE`, `If-Match` 412, `MKCALENDAR` refused (collections are fixed). Verify: tests for create/edit/complete/delete round trip and hostile bodies (DOCTYPE, huge, wrong component, wrong UID).
- [ ] **S3. Client check without a phone.** Run a CalDAV client library or `curl` script against the flag-on app in a throwaway compose project (not the live stack): discovery from `/.well-known/caldav`, calendar-query, multiget, create/edit/delete. Verify: script passes; log shows no secrets.
- [ ] **S4. Owner iPhone and Mac test** (manual, owner). Steps in a short checklist; result recorded here. **Go/no-go decision stops here.**

## Cutover (second approval, after S4 passes)

- [ ] **P1.** Data check and migration notes: every `calendar_events`/`caldav_todos` row serves; no change to the schema beyond what is unused.
- [ ] **P2.** Compose: expose the embedded listener on the existing host port; remove Radicale, its volume and scripts (owner review, backup first). Keep the image pinned in git history for rollback.
- [ ] **P3.** Delete the CalDAV client and sync engine; collapse the pending states; update the Settings and wizard copy.
- [ ] **P4.** Docs: ADR-012, trust.md, architecture.md, README, `.env.example`, STATE.md.
- [ ] **P5.** Deploy with `scripts/deploy.sh` (backup, build, readyz check, rollback tag).

## Execution notes / deviations

(none yet)
