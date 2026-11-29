# EVO-3 plan: configurable auth header + `/readyz`

One PR on a new branch from `main` (`feat/EVO-3-auth-header`). Rust checks after every Rust step: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test -p career-os-api`. Use a cache slot (`CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-{a,b}`); loopback TCP tests and e2e need an unsandboxed run.

## Steps

1. [x] **Config** (`crates/api/src/config.rs`; struct literals in `crates/api/src/users_tests.rs:40`, `crates/api/src/routes/onboarding_tests.rs:75`, `config.rs` tests ~line 326)
   - Rename `allowed_tailscale_user` → `allowed_auth_user`; read `ALLOWED_AUTH_USER`, then `ALLOWED_TAILSCALE_USER`; record which name was used.
   - Add `auth_user_header` (default `Tailscale-User-Login`). In `validate_startup`, refuse an invalid header name, and refuse both admin names when they differ.
   - Error text names the variable actually used.
   - Verify: config unit tests for the default header, a custom header, an invalid header, the new name alone, the old name alone, both equal, both different.
2. [x] **Bootstrap messages** (`crates/api/src/users.rs` ~lines 109–131)
   - Use `allowed_auth_user`; the "not set" and "does not match" errors name the variable in use.
   - Verify: existing `users_tests.rs` bootstrap tests pass; one new test asserts the message with `ALLOWED_AUTH_USER`.
3. [x] **Middleware** (`crates/api/src/middleware/auth.rs`, `crates/api/src/lib.rs:25,73`)
   - Read `base.config.auth_user_header`; the missing-header error names it.
   - Rename `tailscale_auth_middleware` → `auth_user_middleware`. Keep the `TAILSCALE_USER_HEADER` const as the default.
   - Exempt `/readyz` next to `/healthz`.
   - Verify: a `users_tests.rs` test with `auth_user_header = Remote-User`: `Remote-User: admin` gets in; only `Tailscale-User-Login` gets `401` with `Remote-User` in the message.
4. [x] **`/readyz`** (`crates/api/src/routes/health.rs`, `crates/api/src/openapi.rs` test)
   - `ReadyResponse { status, db, control_db }`. Probe each pool with `BEGIN IMMEDIATE; ROLLBACK` inside a 1 s `tokio::time::timeout`; `SQLITE_BUSY` or timeout counts as ready.
   - `200` when all probes pass, else `503`. Add to `router()` and `#[openapi(paths(healthz, readyz))]`.
   - Verify: tests for `200` without a login, `503` after `pool.close()`, `200` within 1.5 s while another connection holds a write lock; the OpenAPI test asserts `/readyz`.
5. [x] **Compose** (`docker-compose.yml:36`)
   - Drop the `:?` guard on `ALLOWED_TAILSCALE_USER`. Add no `environment:` default for the new variables (they come through `env_file`). Leave `ports:`.
   - Verify: `ALLOWED_AUTH_USER=you@example.com docker compose config -q` and `ALLOWED_TAILSCALE_USER=you@example.com docker compose config -q` both pass (no `.env` present, or `--env-file /dev/null`).
6. [-] **E2E** (skipped: the project dropped Playwright, see EVO-17; `e2e/` is untouched and still uses the old name and header, which keep working) (`e2e/run-local.sh`, `e2e/playwright.config.ts`, `e2e/specs/household.spec.ts`)
   - Household mode sets `ALLOWED_AUTH_USER=admin@example.com`. `webServer.url` uses `/readyz`. The household spec takes the header name from one constant.
   - Verify: `cd e2e && npm test` (needs `web` built; ports 18100+).
7. [x] **Docs and env** (`.env.example`, `docs/trust.md`, `docs/architecture.md`, `docs/glossary.md`, `docs/charter.md`, `README.md`, `docs/adr/ADR-005-household-users.md`, `project/STATE.md`)
   - As listed in the spec's Docs Impact, including the header trust rule and the EVO-4 note (replacing `header_up`, forged-header check through Caddy).
   - Verify: `git grep -n "ALLOWED_TAILSCALE_USER"` shows it only as the alias; a PII scan of tracked and untracked files is clean.
8. [x] **PR**
   - Commit as the `yaaf-some` noreply identity, open the PR, keep `CI Gate` green. The CI smoke keeps `ALLOWED_TAILSCALE_USER` (proves the alias).

## Verification (report exact output)

- Rust: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`
- Web (only if touched; not expected): `cd web && npm run typecheck && npm test && npm run build`
- Scanner: not touched.
- `cd e2e && npm test`: not run (Playwright dropped)
- `docker compose config -q` (both variable names, as in step 5)
- Trivy: not needed (no Dockerfile or base image change).

## Deploy (only when the owner says)

- No `.env` change is needed: `ALLOWED_TAILSCALE_USER` still works and the header default is unchanged.
- Smoke check: `docker compose -p career-os exec app /app/career-os-api --healthcheck`, then `/readyz` through the `tailscale serve` URL returns `200`, and `/api/me` still returns the owner.
