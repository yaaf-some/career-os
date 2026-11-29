# JOB-15 plan: Access guard and household users

There are three PRs, merged in order. Each leaves the app working for the admin alone, so each one can ship by itself. Rust checks run on every step that changes Rust: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test -p career-os-api`. Web checks: `cd web && npm run typecheck && npm test && npm run build`.

## PR A: lock down, plus a database per user (admin only, same behavior)

1. [x] **Control database** (`crates/api/migrations-control/0001_users.sql`, `db.rs`)
   - Create `users` and `oauth_states`, with a pool opener for each.
   - Verify: migration tests.
2. [x] **Bootstrap and fail-closed start** (`config.rs`, `main.rs`)
   - Create the admin from env on an empty control database, pointing at the existing database and `DATA_DIR`, and copy the Drive folder IDs into the admin's settings.
   - Add the start-up refusals and open mode.
   - Verify: unit tests for each refusal; run the bootstrap on a copy of the latest backup in the scratchpad and print counts only.
3. [x] **`UserCtx` and middleware** (`user_ctx.rs`, `middleware/auth.rs`, `lib.rs`), together with `e2e/run-local.sh` setting `CAREER_OS_AUTH_OPEN=true`
   - Look up the user, add the status gates and an admin-only guard, and cache pools.
   - Verify: TCP tests for `401`, `403 NOT_A_USER`, `USER_DISABLED`, `409 ONBOARDING_REQUIRED` and the admin guard; `cd e2e && npm test`.
4. [x] **Handlers use the caller's database and folder** (all `routes/**`, `state.rs`, `profile/**`)
   - Replace `state.pool` with `ctx.pool` (252 uses) and `config.data_dir` with `ctx.data_dir`.
   - Read Drive folder IDs and the home location from the user's settings.
   - Verify: the full Rust suite; `grep -rn "state.pool" crates/api/src/routes` finds only control-database uses.
5. [x] **Google per user** (`routes/auth.rs`, token loader)
   - Store state in `oauth_states`; the callback finds the user from the state; disconnect affects only the caller.
   - Add `GET /api/me`.
   - Verify: fake-Google tests for the right user, a forged, expired or reused state, and disconnect.
6. [x] **Scheduler per user** (`scheduler.rs`)
   - Run each job once per active user, keeping each user's failures to that user.
   - Verify: a two-user test with fake upstreams.
7. [x] **Backups for every database** (`main.rs` `--backup-stdout --db`, `--list-dbs`, `scripts/backup-db.sh`)
   - Verify: a script test against an e2e instance with two users; each file opens and holds the right counts.
8. [x] **Isolation test** (`crates/api/tests/household_isolation.rs`)
   - With two users, each sees only their own jobs, sources, settings, Today, tracker, files and tokens.
9. [x] **Docs for A**
   - `docs/trust.md` §1–2, `ADR-005`, `docs/architecture.md` storage and context sections, `.env.example`, and `docker-compose.yml` without the placeholder default.
   - Then PII-scan, commit with the noreply identity, and open PR A.

PR A notes: bootstrap checked on a copy of the 2026-11-29 backup (counts unchanged: 194 jobs, 3 applications, 1 Google token, 57 sources; Google still connected; copy deleted). Login, isolation, OAuth-state, scheduler and backup-target tests are in `crates/api/src/users_tests.rs`; `routes_use_the_callers_state` keeps routes off the base state. E2E: 69 passed, 1 skipped. Not yet run: `scripts/backup-db.sh` against a container with two users (needs the new image; done at deploy).

## PR B: outside-write guard and confirms

10. [x] **`outside_writes` table** (`crates/api/migrations/0009_outside_writes.sql`) **and guard** (`outside_writes.rs`)
    - Verify: unit tests for counting, the limit, `0` turning a kind off, failures counting, and the 2-of-1 refusal.
11. [x] **Wire the 5 writes**
    - `routes/tailor.rs`, `routes/profile_docs.rs`, `routes/comms.rs` and `routes/tracker.rs`.
    - Add `GET /api/outside-writes`.
    - Verify: tests that each write saves a row, and that a write at the limit gets `429` with zero upstream calls.
12. [x] **Web**
    - Confirm dialogs, the outside-writes list and usage, Drive folder settings with the identical-folder refusal, and the `429` message.
    - Verify: the web checks, plus `e2e/specs/outside-writes.spec.ts` (cancelling sends no request).
13. [x] **Docs for B**
    - `docs/trust.md` outside writes, plus the route table.
    - Then PII-scan, commit, and open PR B.

PR B notes: Move to Google Docs already had a confirm dialog listing each Doc, so it is unchanged. Gmail drafts get no confirm (they never send). E2E: 73 passed, 1 skipped.

## PR C: household admin and onboarding

14. [x] **Household routes** (`routes/household.rs`)
    - List, add, disable and enable users; the admin can't disable themselves; adding a user creates an empty database.
    - Verify: route tests.
15. [x] **Onboarding routes** (`routes/onboarding.rs`)
    - Steps and status, the folder step (create "Career OS" via `drive.file`, or a pasted link), and profile Docs from templates (counted against the limit), then finish.
    - Verify: fake-Google tests through every step.
16. [x] **Web**
    - The not-set-up page, the onboarding wizard (`features/onboarding/`) and Settings → Household (`features/settings/household/`), with the checklist and console links.
    - Verify: the web checks.
17. [x] **E2E** (`e2e/specs/household.spec.ts`)
    - The admin adds user B; B onboards with mocked Google routes; each user sees only their own data.
    - Verify: `cd e2e && npm test`.
18. [x] **Docs for C**
    - `docs/glossary.md`, a `README.md` section on adding a household user, and the architecture routes.
    - Then PII-scan, commit, and open PR C.

PR C notes:
- The wizard reuses the existing Drive folder, rules, sources and profile Docs routes. Invited users may reach exactly those prefixes (`middleware/auth.rs`, with a unit test).
- Profile Docs: `POST /api/onboarding/profile-templates` writes heading-only files into the user's own profile folder, and the existing move route creates the Docs after a confirm, so they count against the Docs limit and are recorded like any other.
- Creating the "Career OS" folder happens at most once per user (`FOLDER_ALREADY_SET`); it isn't a Doc and isn't counted.
- E2E found that unknown and disabled logins got raw JSON instead of the not-set-up page. Fixed: they may load the static app; `/api` stays closed.
- `e2e/run-local.sh <port> household` runs a second app that checks logins (port + 50 in Playwright) for `household.spec.ts`. Google steps are mocked in the browser there and covered against a fake Drive in `routes/onboarding_tests.rs`.

## Deploy (only when the owner says to bring the app back online)

19. [x] Start the old containers, back up, then deploy PR A.
    - Smoke checks: `/healthz`, `/api/me`, job and source counts the same as before, Google still connected.
    - With the owner present, run the forged-header check through the `tailscale serve` URL and record the result in `docs/trust.md`.
20. [x] Deploy B and then C, each after a backup with the new multi-database script and a smoke check.

Deploy record (2026-11-29):
- Differences from the plan: the backup came from a one-off container of the old image with no network, so the old app never went live; A, B and C went out in one deploy with that one backup.
- Passed: `/healthz`; `401` without a login; `403 NOT_A_USER` for an unknown one; admin `active` with Google connected; 194 jobs, 4 applications, 57 sources, 3 settings, 1 token and 14 threads unchanged; forged header through `tailscale serve` replaced (sent from the host); `scripts/backup-db.sh` wrote the admin and control databases; no warnings or errors in the log.
- Not covered: real Google onboarding steps and a per-user backup file (there is only the admin so far).

## Notes

- Nothing touched the live instance before step 19. The bootstrap is tested on a backup copy in the scratchpad only.
- PR A's step 4 is the big one: mechanical, but wide. If it fails review, the isolation test (step 8) is the backstop.
- Usage: this is roughly three of the earlier units in size. I'll do it inline, in this session.
