pass

# google-teardown check

Audit of `crates/` on main (20a05a3).

- `cargo fmt --all --check`: clean.
- `cargo clippy --all-targets --all-features -- -D warnings`: clean.
- `cargo test --locked`: all suites pass (68 + 558 + 11 + doc tests; 0 failed).
- `cargo machete --with-metadata crates`: no unused dependencies in `crates/api` or `crates/ai-bridge`.

Remaining `google` references in `crates/` were reviewed and kept, since each is live or a regression guard:

- Migrations `0002`, `0005`, `0008`, `0009`, `0017` (history; `0017` drops the Google tables).
- Regression tests that assert the Google routes and env var are gone (`openapi.rs`, `routes/auth.rs`, `lib.rs`, `config.rs`, `db.rs`, `sync/caldav.rs`).
- Test fixtures with Google Calendar or Docs URLs (`routes/workspace.rs`, `routes/tailor.rs`).
- Live code: Gmail app-password onboarding hints (`onboarding/detect.rs`), the `metadata.google.internal` SSRF block (`onboarding/detect.rs`), and the `go`/`google` claim pair (`ai/claims.rs`).

No code changed. No dependency is unused, so none was removed.
