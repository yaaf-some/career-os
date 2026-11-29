# JOB-15: Access guard and household users

**Status:** Approved (2026-11-29; owner chose one database per user, fully separate)
**Linear:** none yet (local id; rename if `JOB-15` is taken)

## Problem

The tailnet login check is the app's only defense. Anyone who passes it can do everything, and the app is built for one person.

1. **Login check fails open.** `evaluate_auth` (`crates/api/src/middleware/auth.rs`) allows every request when `ALLOWED_TAILSCALE_USER` is unset or blank. `docker-compose.yml` falls back to the placeholder `you@example.com`.
2. **Single-person design.** Everything belongs to whoever passes the login check:
   - one database (~30 tables, 252 `state.pool` uses),
   - one profile folder (`DATA_DIR`),
   - Drive folder IDs taken from env,
   - one Google token (`oauth_tokens`, one row per provider), and
   - one scheduler that syncs that one account.
3. **Outside writes have no limit, confirmation or record:**
   - Tailor creates 2 Docs per run (`routes/tailor.rs`).
   - Move to Google Docs creates 1 Doc per profile file (`routes/profile_docs.rs`).
   - Email draft creates or updates a Gmail draft, and Calendar reminder creates an event (`routes/comms.rs`).
   - Marking an application applied creates a Linear issue (`routes/tracker.rs`).
   - None of these web actions asks you to confirm.
4. **Written Docs can be read back.** Nothing stops the output folder from being the same as the projects folder. If they match, generated Docs are read back into prompts as your own reports.
5. **Same-machine processes are trusted.** The API trusts the `Tailscale-User-Login` header from any process on the Mac. Also unverified: whether `tailscale serve` removes a forged copy of that header sent from a tailnet device.

## Direction (owner decision, 2026-11-29)

- Each household user has **their own data and their own Google connection** (their own Docs and Drive). Nobody sees anyone else's data.
- It starts with the admin (the owner) only.
- To add a user, the admin does two steps outside the app: invite them to Tailscale and add them as a Google Cloud test user. The admin then adds them in the app, and the new user goes through onboarding.

## Goals

- **Fail closed:** the app refuses to start without a valid admin. Unknown logins get nothing.
- **One database per user:** each user's data lives in their own SQLite file. A missing `WHERE user_id = ?` can't leak data, because another user's data isn't in the same database. A small control database lists users.
- **Your data stays as it is:** the existing database and `DATA_DIR` become the admin's, with no data migration.
- **Per-user settings:** each user has their own Google token, Drive folders, settings, profile, sources, scheduler runs and outside-write limits.
- **Household page:** the admin can add and disable users. It shows the outside steps each new user needs.
- **Onboarding:** on first visit, a new user connects Google, picks Drive folders, fills targeting and skills, creates profile Docs from blank templates, and adds sources.
- **Guarded outside writes:** one check per write, with a daily limit per user and a visible record. Docs and Calendar events get confirm dialogs.
- **Folder check:** the app refuses folder settings where the output folder is the projects folder.
- **Backups cover every database.**

## Non-Goals

- Sharing data between users (shared jobs, shared sources). Each user scans on their own, even if they target the same companies.
- A separate Google Cloud project per user. One OAuth app is shared, and each user signs in with their own Google account.
- Linear for non-admin users. The Linear key stays in env, so only the admin gets Linear issues.
- Protection from other processes on this Mac. That's documented as accepted.
- Revoking the Google grant, rewriting git history, new Google scopes.

## Design

### Storage layout

- **Control database** `career-os-control.db`, next to the existing database in the `career_os_db` volume, with its own migrations folder (`crates/api/migrations-control/`):
  - `users`: `id`, `tailscale_login` (unique, lowercased), `google_email` (shown on the Household page so the admin knows what to add in Google Cloud), `display_name`, `role` (`admin|user`), `status` (`invited|active|disabled`), `db_file`, `data_dir` (admin only), `created_at`, `onboarded_at`.
  - `oauth_states`: `state`, `user_id`, `created_at`. States expire after 10 minutes and are used once.
- **User databases** use the existing schema and migrations, unchanged, plus the new `outside_writes` table:
  - The admin's is the existing `DATABASE_URL` file.
  - New users get `users/<id>.db` in the same volume.
- **Profile files:**
  - The admin keeps `DATA_DIR` (`/data:ro`).
  - New users have no folder. Their profile is app rules (targeting and skills forms) plus their own profile Docs, which ADR-004 already supports as the source of truth.

### Bootstrap and fail-closed start (`config.rs`, `main.rs`)

- On first start with an empty control database, the app creates the admin from `ALLOWED_TAILSCALE_USER`, pointing at the existing `DATABASE_URL` and `DATA_DIR`.
- After that, env changes never change who the admin is. A different `ALLOWED_TAILSCALE_USER` is refused at start.
- The app also refuses to start if:
  - there's no admin login,
  - the admin login is a placeholder (`you@example.com`, anything `@example.com`), or
  - `CAREER_OS_AUTH_OPEN=true` is set with a non-loopback bind.
- `CAREER_OS_AUTH_OPEN=true` is for e2e and dev only. It acts as the admin and logs a warning on every start.
- `CAREER_OS_TEST_LOGINS=true` (loopback only) accepts `example.com`-style logins, for e2e specs that sign in as several users.

### Request context (`middleware/auth.rs`, new `crates/api/src/user_ctx.rs`)

- The middleware looks the login up in `users`:
  - missing header → `401`
  - unknown login → `403 NOT_A_USER`
  - `disabled` user → `403 USER_DISABLED`
- Otherwise it adds `UserCtx { user, pool, data_dir }` to the request:
  - Pools are opened on first use, with migrations run, and cached per user. Disabling a user closes their pool.
- The `invited` status limits what a user can reach:
  - An `invited` user can reach only `/api/me`, the onboarding routes, Google connect and the static app.
  - Everything else returns `409 ONBOARDING_REQUIRED`.
- Admin-only routes (`/api/household/*`) check `role = admin`.
- Handlers switch from `state.pool` to the caller's pool, and from `state.config.data_dir` to the caller's `data_dir`. This is mechanical, with no change to the queries.
- Shared things stay in `AppState`: config, HTTP clients, the AI bridge, the scanner URL, the cipher and the control pool.
- Per-user settings take the place of env:
  - Drive output and projects folder IDs come from the user's `settings` table (`drive_output_folder_id`, `drive_projects_folder_id`). For the admin, the env values apply when those are unset, so nothing is copied at bootstrap. The home location already lives in settings.
  - Personal env values (Drive folders, `HOME_LOCATION_AREA`, `CAREER_OS_PROFILE_SUMMARY`, Linear) apply to the admin only.
  - An output folder equal to the projects folder is ignored, and saving folder settings (PR B) refuses it.

### Google per user (`routes/auth.rs`, token loading)

- Each user's token is the existing single row in their own database.
- The connect URL stores `state` → user in `oauth_states`. The callback finds the user from the state, saves the token into that user's database, and deletes the state.
  - The callback doesn't trust the request's login for this. The state decides.
  - The loopback exemption for the callback stays.
- Disconnect removes only the caller's token.
- New `GET /api/me` returns login, role, status, display name and whether Google is connected.

### Scheduler (`scheduler.rs`)

- Each job (Google sync, hourly scoring, daily social scan, 3-day ATS scan) runs once per `active` user, one user at a time.
- A failure for one user is logged without that user's data and doesn't stop the others.
- Users with no Google connection skip the Google sync.

### Household admin (`routes/household.rs`, `web/src/features/settings/household/`)

- `GET /api/household/users` lists users.
- `POST /api/household/users` takes a Tailscale login, Google email and display name, and creates an `invited` user with an empty database.
- `POST /api/household/users/{id}/disable` and `/enable`. The admin can't disable themselves.
- No delete for now. The database file stays until the admin removes it by hand.
- The page shows a checklist for each invited user:
  1. Invite them to your tailnet (link to the Tailscale admin console).
  2. Add their Google email as a test user (link to the Google Cloud Audience page).
  3. Send them the app link.
- The app can't check steps 1 and 2. They're shown as reminders.

### Onboarding (`routes/onboarding.rs`, `web/src/features/onboarding/`)

The onboarding wizard shows for `invited` users. Each step saves as it goes, and the user can come back later.

1. **Welcome:** their name, and what the app does with Google (drafts only, Docs only in the folder they pick).
2. **Connect Google:** the existing OAuth flow, tied to them.
3. **Drive folders:** they paste a projects folder link (read-only) or skip, and paste an output folder link or let the app create a "Career OS" folder through `drive.file`. Identical folders are refused.
4. **Targeting and skills:** the existing rules forms, with no YAML import.
5. **Profile Docs:** creates blank profile Docs from built-in templates with headings only, in their output folder. They count against the limit and need a confirm. This step can be skipped.
6. **Sources:** the existing sources manager, with search presets offered.

Finishing sets the user to `active` and fills in `onboarded_at`. The admin is `active` from bootstrap and never sees onboarding.

### Outside-write guard (`crates/api/src/outside_writes.rs`)

- The `outside_writes` table goes in each user's database: `id`, `created_at`, `kind` (`doc|draft|event|linear`), `job_id`, `target_id`, `title`, `status` (`started|done|failed`) and `error`.
- `begin(ctx, kind, n, …)` works like this:
  1. It counts the user's last 24 hours of rows of that kind, in any status. Failures count too.
  2. It refuses with `429 OUTSIDE_WRITE_LIMIT` if `n` more would go over the limit. The message gives the limit and when it frees up.
  3. Otherwise it saves `n` `started` rows, which are finished later as `done` or `failed`.
- Daily limits come from env, per user, with these defaults:
  - `OUTSIDE_WRITE_LIMIT_DOCS=12`
  - `..._DRAFTS=30`
  - `..._EVENTS=10`
  - `..._LINEAR=20`
- `0` turns that kind off. Onboarding's profile Docs count too.
- Wired before the 5 writes in Problem 3. Tailoring reserves 2 Docs before creating either one.
- `GET /api/outside-writes?limit=50` returns recent rows and, for each kind, the amount used against its limit.

### Web

- `useMe()` decides between the not-set-up page, onboarding and the app.
- The admin sees Settings → Household.
- Confirm dialogs, each saying how many things it creates and where:
  - Tailor (2 Docs)
  - Move to Google Docs (N Docs)
  - Profile Docs in onboarding (N Docs)
  - Calendar reminder (1 event)
- Settings → Connections:
  - a "Recent outside writes" list, plus usage against each limit
  - Drive folder settings, which previously came from env

### Backups (`scripts/backup-db.sh`, `main.rs`)

- `--backup-stdout` gains a `--db control|<user_id>` option, and `--list-dbs` prints user ids only.
- The script backs up the control database and every user database into the same timestamped folder.
- The 0700/0600 permissions and the 14-day cleanup stay the same.

## Acceptance Criteria

- [ ] Start-up refusals: no admin, a placeholder admin, an admin that differs from the control database, or open mode on a non-loopback bind.
- [ ] On a copy of the live backup: the bootstrap makes one admin pointing at the existing file, the Drive folder IDs are copied to settings, every table count is unchanged, and Google still shows as connected. Counts are printed only.
- [ ] Access over TCP: a missing header gets `401`; an unknown login `403 NOT_A_USER`; a disabled user `403 USER_DISABLED`; an invited user `409 ONBOARDING_REQUIRED` outside onboarding; a non-admin `403` on `/api/household/*`.
- [ ] **Isolation:** two users (admin and user B) each add a job, a source, a setting and a Google token through the API. Each sees only their own data in lists, detail views, search, Today, the tracker, files and outside writes. B's requests never touch the admin's database file.
- [ ] **Google:** the callback saves the token to the user whose state it carries, even if a different logged-in user's browser finishes it. A forged, expired or reused state saves nothing. Disconnect affects only the caller.
- [ ] **Scheduler:** with two active users and fake upstreams, each user's sync writes only to their own database, and one user's failure doesn't stop the other.
- [ ] **Household:** the admin adds a user, who appears as invited with the checklist. Disable blocks the next request, and the admin can't disable themselves.
- [ ] **Onboarding:**
  - With fake Google, an invited user can finish every step and becomes active.
  - Identical folders are refused.
  - Profile Docs are created from templates in the user's output folder, after a confirm.
- [ ] **Outside writes:**
  - Each of the 5 writes, plus the onboarding Docs, saves a row and finishes it.
  - At the limit, a write gets `429` with zero upstream calls.
  - A limit of `0` turns a kind off.
  - Tailoring with only 1 Doc left is refused before any Doc is created.
- [ ] **Confirm dialogs:** cancelling sends no request (Playwright).
- [ ] **Backups:** the script writes the control database plus one file per user, each opening with SQLite and holding the right row counts.
- [ ] The e2e harness passes with `CAREER_OS_AUTH_OPEN=true`. A two-user Playwright spec covers onboarding and isolation, sending each user's login as a header.
- [ ] On deploy, with the owner present: a forged `Tailscale-User-Login` through the `tailscale serve` URL comes back as the owner, which proves serve replaces the header. The result goes in `docs/trust.md`.
- [ ] Full Rust, web, scanner and e2e checks pass, and `CI Gate` is green.

## Docs Impact

- `docs/trust.md`: §1 covers users, roles, statuses, fail-closed start, one database per user, per-user Google tokens and OAuth state, same-machine trust as an accepted risk, and the serve header result. §2 covers backups of every database and the new outside-write records.
- `docs/adr/ADR-005-household-users.md`, new: one database per user (and why not a `user_id` column), the control database, admin steps outside the app, and no sharing between users.
- `docs/architecture.md`: storage layout, request context, scheduler per user, and the new routes (`/api/me`, `/api/household/*`, `/api/onboarding/*`, `/api/outside-writes`).
- `docs/glossary.md`: admin, user, invited/active/disabled, control database, outside write.
- `README.md`: adding a household user, step by step.
- `.env.example` / `docker-compose.yml`: `CAREER_OS_AUTH_OPEN`, the limits, a note that Drive folder env values only seed the admin, and no placeholder default.
