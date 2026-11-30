# EVO-3: configurable auth header + `/readyz`

**Status:** Approved (2026-11-29; owner accepted every proposed answer)
**Linear:** JOB-10 (roadmap id `EVO-3`, Track A: edge and auth)
**Source blueprint:** `docs/specs/01-architecture-edge.md` §2 "Auth", §4.A, §4.C. `project/evolution.md` wins where they differ (no break-glass port).

## Problem

EVO-4 will put a Caddy tailnet node (`caddy-tailscale`, `tailscale_auth` + `header_up`) in front of the app, and the app will lose its host port. Two things block that:

1. **The identity header is hardcoded.** `middleware/auth.rs:15` reads only `Tailscale-User-Login`. Caddy can set that header, but the app shouldn't depend on one proxy's header name. The "missing header" error (`auth.rs:135`) names it too.
2. **No readiness check.** `/healthz` (`routes/health.rs`) runs a read (`SELECT 1`) and always returns `200`, even when `db_ok` is false. A full disk, a read-only volume or a broken WAL file still looks "ok". Caddy (and later Litestream, EVO-6) needs a check that says "this app can write".

The variable name `ALLOWED_TAILSCALE_USER` also ties config to one vendor. The blueprint calls it `ALLOWED_AUTH_USER`.

## Already covered (no work)

| Item | Where it already is |
|---|---|
| Fail-closed start (no admin login, placeholder login, open mode off loopback) | `config.rs` `validate_startup` (JOB-15) |
| Admin can't be changed by editing the env | `users.rs` `bootstrap` (JOB-15) |
| `/healthz` liveness, exempt from login, used by `--healthcheck` and Playwright | `routes/health.rs`, `auth.rs:103`, `main.rs` `healthcheck`, `e2e/playwright.config.ts` |
| WAL mode, `busy_timeout(5s)` on every pool | `db.rs` `open_pool` |
| `tailscale serve` replaces a forged `Tailscale-User-Login` | Checked 2026-11-29 (`docs/trust.md`, same-machine trust) |
| Multi-user context (`UserCtx`, per-user DBs) | JOB-15, ADR-005. The blueprint's `user_id` threading is moot. |

## Goals

- **`AUTH_USER_HEADER`**, default `Tailscale-User-Login`. Parsed once at start into a `HeaderName`; an invalid name refuses start. The middleware reads only this header. Login rules (trim, case-insensitive match, `users` table lookup) don't change.
- **`ALLOWED_AUTH_USER`** as the documented name for the admin login, with `ALLOWED_TAILSCALE_USER` still accepted. One config value, filled from `ALLOWED_AUTH_USER` first, then `ALLOWED_TAILSCALE_USER`. Both set and different: refuse start. Every error names the variable actually in use.
- **`GET /readyz`**, exempt from login like `/healthz`. It checks the base database and the control database: each must take a write lock. `200 {"status":"ready","db":true,"control_db":true}` or `503` with the same shape. Booleans only, no paths or error text.
- **Compose works with either variable name.**

## Non-Goals

- Caddy, `Caddyfile`, removing the host port, OAuth redirect and CORS origin changes: EVO-4.
- Any break-glass port or path (`project/evolution.md`).
- Renaming the `tailscale_login` column, API field or web copy ("Tailscale login" stays true under Caddy).
- Removing `ALLOWED_TAILSCALE_USER`.
- Authentik, Pangolin or `Remote-User` presets. The header is a name, nothing more.
- Checking per-user databases in `/readyz`: they open lazily on first request, and probing them would open every one.

## Owner questions

1. **Probe depth:** `BEGIN IMMEDIATE` then `ROLLBACK` (takes the write lock, writes nothing), or a real write to a probe row? (Proposed: the lock. No migration and no WAL churn every 30 s. It catches a read-only volume, missing or unwritable `-wal`/`-shm` files and a closed pool. It doesn't catch a full disk; Litestream in EVO-6 will report that.)
2. **Docker healthcheck:** keep `--healthcheck` on `/healthz`? (Proposed: yes. The container stays "alive" while the DB is briefly unwritable, so compose doesn't flap. Caddy's `health_uri` uses `/readyz` in EVO-4.)
3. **Primary name:** make `ALLOWED_AUTH_USER` the documented name now, with `ALLOWED_TAILSCALE_USER` as a quiet alias (no deprecation warning)? (Proposed: yes. The live `.env` keeps working unchanged.)

## Design

- **Config** (`config.rs`):
  - Rename the field `allowed_tailscale_user` to `allowed_auth_user`. `from_env` reads `ALLOWED_AUTH_USER`, then `ALLOWED_TAILSCALE_USER`. Remember which name was used (`allowed_auth_user_var: &'static str`) for error text.
  - Add `auth_user_header: HeaderName`. Default is the existing `TAILSCALE_USER_HEADER` const (tests import it). `from_env` keeps the raw string. `validate_startup` refuses an invalid header name, and refuses both admin names when they differ (case-insensitive, after trim).
- **Middleware** (`middleware/auth.rs`):
  - Read `base.config.auth_user_header` instead of the const. The missing-header error says `missing <name> header`.
  - Rename `tailscale_auth_middleware` to `auth_user_middleware`.
  - Exempt `/readyz` next to `/healthz`.
- **Readiness** (`routes/health.rs`):
  - `readyz` checks `state.pool` and `state.users.control()` (when there is a registry).
  - Each probe: `BEGIN IMMEDIATE; ROLLBACK` on one pooled connection, inside a 1 s `tokio::time::timeout`.
  - `SQLITE_BUSY` or the timeout counts as **ready**: another writer holds the lock, so the file is writable. A Google sync must not turn the app "not ready".
  - Any other error or a closed pool counts as not ready.
  - Add to the router and `#[openapi(paths(healthz, readyz))]`.
- **Compose** (`docker-compose.yml`): drop the `:?` guard on `ALLOWED_TAILSCALE_USER` (line 36). The app already fails closed, and the guard breaks `.env` files that use only the new name. Both names, and `AUTH_USER_HEADER`, reach the app through `env_file`. No `environment:` default (it would override `.env`, the JOB-16 rule). `ports:` stays (EVO-4).
- **Trust rule (docs and `.env.example`):** the app trusts whatever the configured header says. Set `AUTH_USER_HEADER` only to a header the proxy in front always **replaces**. `tailscale serve` replaces `Tailscale-User-Login` but passes a client-sent `Remote-User` through, so `AUTH_USER_HEADER=Remote-User` behind `tailscale serve` would let any tailnet device claim to be the admin. Note for EVO-4: use Caddy's replacing form `header_up Tailscale-User-Login {http.auth.user.tailscale_login}`, not `+`, and repeat the forged-header check through Caddy.
- **E2E:** `e2e/run-local.sh` household mode uses `ALLOWED_AUTH_USER` (CI smoke keeps `ALLOWED_TAILSCALE_USER`, so both names stay tested). The Playwright `webServer.url` moves to `/readyz`. `household.spec.ts` takes the header name from one constant.

## Acceptance Criteria

- [ ] With no `AUTH_USER_HEADER`, behaviour is unchanged: all existing Rust and e2e tests pass as they are, apart from renames.
- [ ] With `AUTH_USER_HEADER=Remote-User`, a request with `Remote-User: <admin>` gets in. A request with only `Tailscale-User-Login: <admin>` gets `401`, and the message names `Remote-User`.
- [ ] An invalid `AUTH_USER_HEADER` (e.g. `bad header`) refuses start with a clear message.
- [ ] `ALLOWED_AUTH_USER` alone starts the app and bootstraps the admin. `ALLOWED_TAILSCALE_USER` alone still does. Both set and equal: fine. Both set and different: start is refused.
- [ ] Start-up and bootstrap errors (`config.rs`, `users.rs`) name the variable that was used, or both when neither is set.
- [ ] `GET /readyz` without a login returns `200` with `db` and `control_db` true. After `pool.close()` it returns `503` with `db: false`. While another connection holds `BEGIN IMMEDIATE` it still returns `200`, within 1.5 s.
- [ ] `/readyz` is in the OpenAPI document. Its body has no paths or error strings.
- [ ] `docker compose config -q` passes with only `ALLOWED_AUTH_USER` set in the environment, and with only `ALLOWED_TAILSCALE_USER`.
- [ ] Full Rust, web (if touched) and e2e checks pass, and `CI Gate` is green.

## Changes made during implementation (2026-11-29)

- **No e2e changes.** The project dropped Playwright (EVO-17), so `e2e/` is untouched. Rust TCP tests cover the custom header and `/readyz`.
- **The probe runs as its own task** with `PRAGMA busy_timeout = 250` around `BEGIN IMMEDIATE`/`ROLLBACK`, then restores 5000. The 1 s timeout only stops waiting; it never cancels a query, so a connection can't go back to the pool inside a transaction. A connection whose rollback fails is detached.
- **The env config keeps one `env_error`.** `from_env` records an invalid header or conflicting admin names, and `validate_startup` refuses with it.
- **`/readyz` reads the base state** (it needs the control pool), so `routes_use_the_callers_state` lists `health.rs` twice.
- **Closed-pool coverage:** the TCP test closes the control pool (`503`, `control_db: false`); a unit test covers a closed base pool.
- **Compose:** without the `:?` line, the admin login reaches the app only through `.env` (`env_file`). A value set only in the shell is no longer passed.

## Docs Impact

- `docs/trust.md`: §1 identity bullet (configurable header, `/readyz` exempt), the header trust rule, same-machine trust wording.
- `docs/architecture.md`: request path and Deployment "Access" line; `/readyz`.
- `docs/glossary.md`: `ALLOWED_AUTH_USER` (alias `ALLOWED_TAILSCALE_USER`), `AUTH_USER_HEADER`.
- `docs/charter.md` line 12, `README.md` lines 21 and 37, `docs/adr/ADR-005-household-users.md` (one-line note, not a new ADR).
- `.env.example`: `ALLOWED_AUTH_USER=you@example.com`, commented `# AUTH_USER_HEADER=Tailscale-User-Login` with the trust rule.
- `project/STATE.md` gotcha: "localhost calls need the `AUTH_USER_HEADER` header (default `Tailscale-User-Login`)".
