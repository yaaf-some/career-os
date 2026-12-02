# EVO-26: Apple Calendar & Reminders via Radicale CalDAV

**Status:** Verified (2026-12-02)
**Track:** G (Self-Hosted & Apple-Native Platform Reset, 2026-12-01)
**Depends on:** EVO-24 (merged in `#92`, `#93`) and the behavior-preserving seams refactor PR (`refactor/evo-25-27-seams`).
**Related:** [project/evolution.md](../../evolution.md), [docs/charter.md](../../../docs/charter.md), [docs/trust.md](../../../docs/trust.md), [docs/architecture.md](../../../docs/architecture.md), reserved **ADR-010** (`docs/adr/ADR-010-radicale-caldav.md`), reserved migration **`0014_*.sql`**.
**Precedes:** **EVO-27a** (attaches `VALARM` triggers to EVO-26's CalDAV writer + Web Push + SMTP digest) and **EVO-27b** (replaces Gmail OAuth with IMAP and deletes shared Google OAuth, `outside_writes.rs`, `confirm.rs`, and `GOOGLE_CLIENT_*` env vars).

## Problem

Today, job-search interviews, prep blocks, and follow-up reminders sync through Google Calendar (`crates/api/src/integrations/calendar.rs`, `crates/api/src/sync/calendar.rs`, and `/api/jobs/{id}/calendar-reminder`):

1. **Google OAuth ceremony & 7-day expiry:** In Google OAuth Testing mode, tokens expire every 7 days (`google_auth.rs`), forcing weekly reconnects just to read upcoming interviews or add a reminder.
2. **Wrong primitive for follow-ups:** Google Calendar lacks `VTODO` tasks, so follow-up reminders were written as 30-minute calendar events, and Career OS's `Done` / `Snooze` actions could not update them (`Today`: *"Done and Snooze don’t change it; move or delete it in Google Calendar"*).
3. **Unnecessary write-guard friction:** Creating a personal reminder required `X-CareerOS-Confirm`, `Idempotency-Key`, `GOOGLE_WRITES_ENABLED`, and `outside_writes` quota checks—ceremony dropped in the 2026-12-01 single-user reset (`project/evolution.md`, `docs/trust.md`).
4. **No native Apple Calendar & Reminders sync:** Mac and iPhone users want interviews directly in **Apple Calendar** (`VEVENT`) and follow-ups directly in **Apple Reminders** (`VTODO`) over Tailscale without Apple ID app-specific passwords or third-party cloud calendars.

## Goals

- **Self-hosted Radicale container on OrbStack:** Add a hardened, digest-pinned **Radicale** CalDAV service (`ghcr.io/kozea/radicale`, Alpine + Python, ~33 MB compressed, multi-arch `linux/arm64` + `linux/amd64`) to `docker-compose.yml`, matching `garage` hardening (`read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, dedicated `radicale_data` volume, loopback port `127.0.0.1:${RADICALE_HOST_PORT:-5232}:5232` for Tailscale HTTPS serve) and joined to `docker-thirdparty` Trivy scanning in CI.
- **Native bidirectional `VEVENT` & `VTODO` sync in Rust:**
  - Dedicated `VEVENT` collection (`interviews`) for interviews and prep blocks (synced with Apple Calendar and `calendar_events`).
  - Dedicated `VTODO` collection (`followups`) for application follow-up reminders (synced with Apple Reminders, `caldav_todos`, and `applications.next_followup_at` — including `Done`, `Snooze`, clear, reschedule, and checking off in Apple Reminders).
- **Clean `VALARM` hook for EVO-27a:** Build `crates/api/src/integrations/caldav/` around typed `EventSpec` / `TodoSpec` domain structs with an explicit `alarms: Vec<AlarmSpec>` field (empty in EVO-26) so EVO-27a can attach `VALARM` triggers without refactoring EVO-26's CalDAV transport, XML parser, or sync engine.
- **Scoped Google Calendar removal only:** Remove Google Calendar consumers (`integrations/calendar.rs`, post-seams `sync/calendar.rs`, `calendar` field on `AppState`, `/calendar-reminder` Google implementation, `Kind::Event` calls, and Google Calendar links/copy on Today, Job Detail, Profile, and Settings) while keeping shared Google OAuth, Gmail/Drive sync, `outside_writes.rs`, `confirm.rs`, and `GOOGLE_CLIENT_*` env vars intact for EVO-27b.
- **Graceful unconfigured / offline behavior:** `app` never `depends_on` `radicale`; when `RADICALE_URL` / credentials are unset or Radicale is temporarily unreachable, local SQLite writes (`calendar_events`, `caldav_todos`, `applications.next_followup_at`) succeed immediately and queue dirty rows (`sync_state = 'pending_push' | 'pending_delete'`) for the next sync.

## Non-Goals

- Deleting shared Google OAuth (`integrations/google_auth.rs`, `routes/auth.rs`, `oauth_tokens`), `outside_writes.rs`, `middleware/confirm.rs`, `GOOGLE_CLIENT_*` env vars, Gmail sync/drafts, or Drive/Docs sync (owned by EVO-25 and EVO-27b).
- Implementing `VALARM` notification rules, PWA Web Push (`worker-src 'self'`), or SMTP digests (owned by EVO-27a).
- Host Tailscale configuration (`tailscale serve`), live `.env` edits, or live Compose deploy during PR execution (`AGENTS.md` rule 6: stops for owner).
- CardDAV contacts sync (contacts stay in SQLite `contacts` / `job_contacts`).
- Recurring event expansion (`RRULE`) or multi-user Radicale accounts (single-user tailnet only).
- Rebuilding shared SQLite tables (`calendar_events`, `applications`, `sync_runs`) in migration `0014_*.sql`; shared tables use additive `ALTER TABLE ... ADD COLUMN` only so parallel EVO-25 / EVO-26 branches merge cleanly.

## Post-Seams Codebase Assumption

EVO-26 lands after the behavior-preserving seams refactor (`refactor/evo-25-27-seams`), which:
1. Splits `AppState::sync_google_workspace` (`state.rs`) into `crates/api/src/sync/{gmail.rs, calendar.rs, drive_docs.rs}`.
2. Moves `/api/jobs/{id}/calendar-reminder` out of `crates/api/src/routes/comms.rs` into its own calendar route module (`crates/api/src/routes/calendar.rs`).
3. Centralizes test state construction on `AppState::for_test` (`state.rs`).
4. Modularizes `web/src/features/settings/connections/` (`ConnectionsSection` + `SettingsView.tsx`).
5. Groups `AppConfig` (`crates/api/src/config.rs`) into per-integration config structs.

## Design

### 1. Radicale Container, Auth & Tailscale Topology

```mermaid
flowchart LR
    Apple["Apple Calendar (VEVENT)\nApple Reminders (VTODO)\nMac & iPhone"] <-->|"HTTPS Basic Auth\nTailnet via tailscale serve :5232"| Radicale["radicale container\nghcr.io/kozea/radicale (Alpine)\n127.0.0.1:5232 · read_only · cap_drop ALL"]
    App["app container (career-os-api)\nRust CalDAV client + sync/caldav.rs"] <-->|"Docker network HTTP\nhttp://radicale:5232"| Radicale
    Radicale <--> Vol[("radicale_data volume\n/var/lib/radicale/collections + users")]
    App <--> DB[("career_os_db volume\nSQLite WAL (0014_*.sql)")]
```

- **Image choice:** Official `ghcr.io/kozea/radicale:<Major.Minor.Patch>@sha256:<digest>` (resolved and Trivy-verified in Plan Step 1). Unlike `tomsquest/docker-radicale` (which runs entrypoint `chown` + `su-exec` requiring `SETUID`/`SETGID`/`CHOWN`), Kozea's official Alpine image runs directly as `USER radicale` (`1000:1000`) with `bcrypt` compiled into `/app/venv`, so `cap_drop: [ALL]`, `security_opt: ["no-new-privileges:true"]`, and `read_only: true` work with zero extra capabilities.
- **Radicale configuration (`deploy/radicale/config`, mounted `:ro`):**
  - `[server] hosts = 0.0.0.0:5232`
  - `[auth] type = htpasswd`, `htpasswd_filename = /var/lib/radicale/users`, `htpasswd_encryption = bcrypt`
  - `[rights] type = owner_only`
  - `[storage] filesystem_folder = /var/lib/radicale/collections`
  - `[web] type = internal`
- **Credentials & bootstrap (`scripts/radicale-init.sh`):**
  - Storing `users` inside the `radicale_data` volume (`/var/lib/radicale/users`) avoids bind-mounting missing files in fresh checkouts/CI and keeps all password hashes out of git.
  - `scripts/radicale-init.sh` (idempotent, modeled on `scripts/garage-init.sh`) reads `RADICALE_USERNAME` and `RADICALE_PASSWORD` from `.env`/environment, hashes the password via Radicale's bundled Python `bcrypt` inside the running container (via stdin, never CLI arguments), writes `/var/lib/radicale/users` (`0600`), and checks an authenticated `PROPFIND` returns `207`.
- **Healthcheck & isolation:**
  - Radicale returns `302` or `401` on unauthenticated web requests, so the Compose `healthcheck` probes `http://127.0.0.1:5232/.web/` and accepts HTTP `200`, `302`, or `401`.
  - Compose exposes `127.0.0.1:${RADICALE_HOST_PORT:-5232}:5232` (never `0.0.0.0`, overridable for `-p career-os-evo26` testing).
  - `app` does **not** `depends_on` `radicale`.
- **Owner host step (stops for owner, `AGENTS.md` rule 6):**
  - On the Mac mini host, the owner exposes `127.0.0.1:5232` to the tailnet over HTTPS (`tailscale serve --bg --https=5232 http://127.0.0.1:5232`), then adds one CalDAV account (`https://<host>.<tailnet>.ts.net:5232/<username>/`) in macOS/iOS Internet Accounts with both Calendars and Reminders enabled. TLS is required by Apple's CalDAV/Reminders clients and is supplied automatically by `tailscale serve`.

### 2. Separate CalDAV Collections for Apple Compatibility

Apple Calendar and Apple Reminders require distinct collections advertising narrow `supported-calendar-component-set` XML properties (`PROPFIND`):
- **`/<username>/<RADICALE_EVENTS_COLLECTION>/`** (default `interviews`, display name `Career OS Interviews`): `supported-calendar-component-set` = `VEVENT`.
- **`/<username>/<RADICALE_TODOS_COLLECTION>/`** (default `followups`, display name `Career OS Follow-ups`): `supported-calendar-component-set` = `VTODO`.

`CaldavClient::ensure_collections()` checks both collections with `PROPFIND` (`Depth: 0`) and creates any missing collection via `MKCALENDAR` with the explicit component set, making first-run setup automatic for both live Radicale and tests.

### 3. Rust CalDAV & iCalendar Layer (`crates/api/src/integrations/caldav/`)

- **Crate choices (`AGENTS.md` rule 7):**
  - **`icalendar` (`0.17.x`, MIT OR Apache-2.0):** Actively maintained RFC 5545 parser and builder supporting `Calendar`, `Event` (`VEVENT`), `Todo` (`VTODO`), `Alarm` (`VALARM`), `chrono` integration, and `TZID` timezone handling (`chrono-tz`). Exact version & minimal features pinned after `Cargo.lock` + `cargo audit` check in Plan Step 1.
  - **`roxmltree` (`0.21.x`, MIT OR Apache-2.0):** Actively maintained, read-only DOM parser for CalDAV `207 Multi-Status` XML (`<D:response>`, `<D:href>`, `<D:getetag>`, `<CS:getctag>`, `<C:calendar-data>`). Rejects `<!DOCTYPE>` / XXE by design and carries zero XML-DoS advisories.
  - **Transport:** Existing `reqwest` (`0.12`) with custom HTTP methods (`PROPFIND`, `REPORT`, `MKCALENDAR`), Basic Auth, `If-Match` / `If-None-Match`, 15 s request timeout, and 16 MiB response cap.
- **EVO-27a `VALARM` Extension Hook:**
  - `integrations/caldav/ics.rs` exposes pure domain builders `EventSpec` and `TodoSpec`, each containing `pub alarms: Vec<AlarmSpec>` (`AlarmSpec { trigger_offset_minutes: i64, description: String }`).
  - `render_event_ics(&EventSpec)` and `render_todo_ics(&TodoSpec)` emit RFC 5545 `VALARM` sub-components (`ACTION:DISPLAY`, `TRIGGER`, `DESCRIPTION`) whenever `spec.alarms` is non-empty.
  - EVO-26 invokes a single helper (`default_alarms(_kind) -> Vec::new()`). In EVO-27a, populating `AlarmSpec` entries in that helper adds Apple Calendar/Reminders push notifications with zero refactor of HTTP/XML/sync code.
- **Untrusted content boundary (`docs/trust.md` §3):**
  - `SUMMARY`, `DESCRIPTION`, `LOCATION`, and `UID` parsed from Radicale are untrusted strings. They are never rendered as HTML, executed, or sent to any AI prompt/model; they are stored as plain text and matched against applications only by `sync/link.rs` deterministic string matching.

### 4. Schema Migration `0014_caldav_radicale.sql` (`ADD COLUMN` Only on Shared Tables)

- **Shared table `calendar_events` (additive `ALTER TABLE ... ADD COLUMN` only):**
  - `caldav_uid TEXT` (unique partial index `uq_calendar_events_caldav_uid WHERE caldav_uid IS NOT NULL`)
  - `caldav_href TEXT`
  - `caldav_etag TEXT`
  - `location TEXT`
  - `source TEXT NOT NULL DEFAULT 'gcal'` (`'gcal'` for historical rows, `'caldav'` for Radicale/CalDAV rows)
  - `sync_state TEXT NOT NULL DEFAULT 'synced'` (`'synced' | 'pending_push' | 'pending_delete'`)
  - `updated_at TEXT`
  - Note: `0001_init.sql` defines `gcal_event_id TEXT NOT NULL UNIQUE`. To avoid rebuilding a shared table, CalDAV rows populate `gcal_event_id = "caldav:" || caldav_uid`, leaving historical `'gcal'` rows untouched and `0001_init.sql` constraints satisfied.
- **New table `caldav_todos`:**
  - Columns: `id`, `caldav_uid` (UNIQUE), `caldav_href`, `caldav_etag`, `application_id` (`REFERENCES applications (id) ON DELETE SET NULL`), `title`, `notes`, `due_at`, `status` (`'needs_action' | 'completed' | 'cancelled'`), `completed_at`, `link_source` (`'auto' | 'manual'`), `sync_state` (`'synced' | 'pending_push' | 'pending_delete'`), `remote_modified_at`, `local_updated_at`, `created_at`, `updated_at`.
  - One open (`status = 'needs_action'`) `VTODO` maps to the application's active `applications.next_followup_at`. Completed `VTODO`s remain as history (`status = 'completed'`) so future follow-ups on the same job mint a fresh `caldav_uid`.
- **New table `caldav_sync_runs`:**
  - Records `id`, `status` (`'running' | 'succeeded' | 'partial' | 'failed'`), `events_pushed`, `events_pulled`, `events_pruned`, `todos_pushed`, `todos_pulled`, `todos_completed`, `error_message`, `started_at`, `finished_at` without altering `sync_runs`'s `CHECK` constraint.
- **Reused table `sync_cursors`:**
  - Stores `caldav_events_ctag` and `caldav_todos_ctag` so unchanged Radicale collections skip `REPORT` fetches when no dirty local rows exist.

### 5. Bidirectional Sync & Conflict Rules (`crates/api/src/sync/caldav.rs`)

1. **Career OS -> Radicale (immediate best-effort + retry on sync):**
   - `POST /api/jobs/{id}/calendar-reminder`:
     - `kind = "interview" | "prep"`: inserts `calendar_events` (`source = 'caldav'`, `sync_state = 'pending_push'`, `caldav_uid = "career-os-evt-<uuid>"`), pushes `VEVENT` via `PUT` if configured.
     - `kind = "followup"`: updates `applications.next_followup_at = starts_at`, creates/updates the application's open `caldav_todos` row (`sync_state = 'pending_push'`, `caldav_uid = "career-os-todo-<uuid>"`), pushes `VTODO` via `PUT` if configured.
   - `PATCH /api/tracker` (`next_follow_up_at` changed): updates or creates the open `caldav_todos` row (`sync_state = 'pending_push'`), or marks it `'pending_delete'` when `next_follow_up_at` is cleared (`null`), then pushes best-effort.
   - `POST /api/jobs/{id}/follow-up/done`: marks the open `caldav_todos` row `status = 'completed'`, `completed_at = now`, `sync_state = 'pending_push'`, then pushes `VTODO` (`STATUS:COMPLETED`) best-effort.
   - `DELETE /api/calendar-events/{id}`: marks `calendar_events` row `'pending_delete'` (or deletes immediately once Radicale `DELETE` succeeds; non-CalDAV legacy rows delete locally).
   - If Radicale is unconfigured or offline, local SQLite updates still succeed (`200 OK`) and `pending_*` rows flush on the next sync.
2. **Radicale -> Career OS (scheduled every `CALDAV_SYNC_INTERVAL_MINUTES`, default 15, and manual `POST /api/sync/caldav`):**
   - Protected by a dedicated `caldav_sync_lock` on `AppState` (never blocks Gmail sync).
   - **Phase 1 (Push dirty):** Ensure collections exist, backfill any open `applications.next_followup_at` lacking an open `caldav_todos` row, and flush `'pending_push'` / `'pending_delete'` rows (`If-Match` when an ETag exists).
   - **Phase 2 (Pull `VEVENT`s):** Check `getctag` -> `PROPFIND` ETags -> `REPORT calendar-multiget` changed `.ics` files -> normalize `DTSTART`/`DTEND` (UTC, `TZID`, `VALUE=DATE`) -> upsert `calendar_events` (`source = 'caldav'`) -> link unlinked events via `sync::link::match_event` (never overwriting existing links) -> prune `calendar_events` where `source = 'caldav' AND sync_state = 'synced'` and UID is gone from Radicale (leaving `'gcal'` history untouched).
   - **Phase 3 (Pull `VTODO`s):** Check `getctag` -> `PROPFIND` ETags -> `REPORT calendar-multiget` changed `.ics` files -> reconcile:
     - Remote `COMPLETED` on a linked open todo -> clears `applications.next_followup_at` (when matching), increments `followup_count`, inserts `job_events (kind = 'followup', to_value = 'done')`.
     - Remote `DUE` / `SUMMARY` edit -> updates `caldav_todos` and linked `applications.next_followup_at`.
     - Remote new `VTODO` created in Apple Reminders -> inserts `caldav_todos`, auto-links via `sync::link::match_event`, and populates `applications.next_followup_at` if currently `NULL` and `status = 'needs_action'`.
     - Remote deletion of an open linked `VTODO` -> deletes `caldav_todos` row and clears matching `applications.next_followup_at`.
   - **Conflict resolution:** `412 Precondition Failed` on `PUT` falls back to pulling the remote revision; `STATUS:COMPLETED` wins over uncompleted edits, otherwise newer `remote_modified_at` vs `local_updated_at` wins.
   - **Triage undo guard (`routes/triage.rs`):** `REMOVE_UNTOUCHED_TRIAGE_APPLICATION` also checks `NOT EXISTS (SELECT 1 FROM caldav_todos WHERE application_id = applications.id)`.

### 6. Google Calendar Teardown & Shared Google Preservation

| Removed in EVO-26 | Preserved until EVO-25 / EVO-27b |
|---|---|
| `crates/api/src/integrations/calendar.rs` & `pub mod calendar;` | `integrations/google_auth.rs`, `routes/auth.rs`, `oauth_tokens` |
| Post-seams `crates/api/src/sync/calendar.rs` (Google Calendar sync) | `sync/gmail.rs`, `sync/drive_docs.rs`, `integrations/gmail.rs`, `integrations/drive.rs` |
| `calendar: CalendarClient` field on `AppState` | `gmail`, `drive`, `cipher` fields on `AppState` |
| Google Calendar implementation + `Confirm` + `outside_writes::reserve_keyed(..., Kind::Event, ...)` calls in `/api/jobs/{id}/calendar-reminder` | `outside_writes.rs` (`Kind::Event` variant left inert for legacy rows), `middleware/confirm.rs`, `GOOGLE_WRITES_ENABLED` |
| `GOOGLE_CLIENT_*` unchanged; `GOOGLE_SYNC_INTERVAL_HOURS` stays for Gmail until EVO-27b | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `GOOGLE_DRIVE_*` |
| Google Calendar URLs & copy (`calendarLink` in `today/links.ts`, `Open in Calendar` links on Today/Activity/Timeline, Google Calendar confirm dialog in `ReminderCard.tsx`, `Calendar` shortcut in `GoogleShortcuts.tsx`, `"Calendar"` mentions in `GoogleCard`, `GoogleSyncPanel`, `CommandPalette`) | `gmailLink`, Drive folder UI, `OutsideWritesCard` |

### 7. Config, Routes & UI Surfaces

- **Config (`crates/api/src/config.rs`, `.env.example`):**
  - `CaldavConfig`: `RADICALE_URL`, `RADICALE_USERNAME`, `RADICALE_PASSWORD` (redacted in `Debug`), `RADICALE_EVENTS_COLLECTION` (default `interviews`), `RADICALE_TODOS_COLLECTION` (default `followups`), `RADICALE_PUBLIC_URL` (optional display hint), `CALDAV_SYNC_INTERVAL_MINUTES` (default `15`, clamped `1..=1440`).
  - `docker-compose.yml`: `RADICALE_HOST_PORT` (default `5232`), `radicale` service + `radicale_data` volume.
- **API Endpoints (`crates/api/src/routes/caldav.rs` + updated `routes/calendar.rs`):**
  - `POST /api/jobs/{id}/calendar-reminder` — creates `VEVENT` (`interview`/`prep`, with optional `location`) or `VTODO` (`followup`) locally and syncs to Radicale (no `X-CareerOS-Confirm`).
  - `DELETE /api/calendar-events/{id}` — deletes an event locally and in Radicale.
  - `GET /api/caldav/status` — returns CalDAV configuration state (never credentials), collection names, `public_url`, `pending_push_count`, and latest `CaldavSyncRunRecord`.
  - `POST /api/sync/caldav` — triggers immediate bidirectional sync (`200 CaldavSyncRunRecord`, or `409 CALDAV_NOT_CONFIGURED` / `409 SYNC_IN_PROGRESS`).
- **Web UI (`web/src/`, adhering to `AGENTS.md` UI Design Contract):**
  - `web/src/features/settings/connections/CaldavCard.tsx`: `InsetGroup` showing CalDAV connection status, last sync counts/timestamp, `"Sync now"` button, and Tailscale CalDAV server/collection info inside a `bg-raised` well (no nested cards, tokens only).
  - `web/src/features/job/activity/ReminderCard.tsx`: removes Google `ConfirmDialog`, removes `confirmedWrite` + `Open in Calendar` link, adds optional `location` input for `interview`/`prep`, displays CalDAV sync status badge & plain-text location, clarifies Apple Calendar (`VEVENT`) vs Apple Reminders (`VTODO`) behavior.
  - `web/src/features/today/FollowUps.tsx` & `TodayView.tsx`: removes Google Calendar links and stale *"Done and Snooze don't change it"* notice; shows plain-text location on agenda items.
  - `web/src/features/profile/GoogleShortcuts.tsx`, `GoogleCard.tsx`, `GoogleSyncPanel.tsx`, `CommandPalette.tsx`, `paletteTargets.ts`: remove Google Calendar shortcut/copy; add `"Sync Apple Calendar & Reminders"` command and `settings-caldav` palette section.

## Acceptance Criteria

- [x] `ALLOWED_TAILSCALE_USER=you@example.com docker compose config -q` passes; `radicale` runs with `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, dedicated `radicale_data` volume, loopback-only port `127.0.0.1:${RADICALE_HOST_PORT:-5232}:5232`, and `app` has no `depends_on` on `radicale`.
- [x] `scripts/radicale-init.sh` is idempotent (run twice cleanly, passes `shellcheck`), sets bcrypt `htpasswd` auth in `/var/lib/radicale/users` inside `radicale_data`, and never prints secrets or hashes.
- [x] `.github/workflows/ci.yml` `docker-thirdparty` extracts the digest-pinned Radicale image from `docker-compose.yml` and runs Trivy (`CRITICAL,HIGH`, `ignore-unfixed: true`, `exit-code: 1`); `actionlint` and `zizmor` pass.
- [x] Isolated Compose rehearsal (`docker compose -p career-os-evo26` with non-default ports) starts `radicale` healthy, initializes credentials, and completes real `MKCALENDAR` + `PUT` + `PROPFIND` + `REPORT` + `DELETE` round-trips for both `VEVENT` (`interviews`) and `VTODO` (`followups`) from `career-os-api`.
- [x] Bidirectional `VEVENT` sync: creating an `interview` or `prep` event via `POST /api/jobs/{id}/calendar-reminder` writes a valid `VEVENT` to Radicale; events added/edited/deleted in Radicale sync into `calendar_events`, normalize to UTC, auto-link by company without overwriting manual links, and prune deleted `source = 'caldav'` rows while preserving legacy `'gcal'` rows.
- [x] Bidirectional `VTODO` sync: setting/snoozing/clearing `next_followup_at` or marking `follow-up/done` updates `caldav_todos` and syncs `VTODO` (`NEEDS-ACTION` / `DUE` / `COMPLETED` / delete) to Radicale; completing, rescheduling, adding, or deleting a `VTODO` in Radicale updates `caldav_todos`, `applications.next_followup_at`, `followup_count`, and `job_events` in Career OS.
- [x] When Radicale is unconfigured or stopped, Career OS stays healthy and writable, all local reminder/follow-up operations succeed (`200`), and dirty rows flush automatically once Radicale returns.
- [x] `EventSpec` and `TodoSpec` expose `alarms: Vec<AlarmSpec>` and `render_*_ics` emits valid RFC 5545 `VALARM` blocks when populated (verified by unit tests), with EVO-26 defaulting to empty `Vec::new()` for EVO-27a.
- [x] Google Calendar consumers (`integrations/calendar.rs`, post-seams `sync/calendar.rs`, `AppState.calendar`, `Kind::Event` calls, Google Calendar links/dialogs in web & e2e) are removed, while Google OAuth (`google_auth.rs`, `auth.rs`), Gmail/Drive sync, `outside_writes.rs`, `confirm.rs`, and `GOOGLE_CLIENT_*` env vars remain intact.
- [x] Migration `0014_caldav_radicale.sql` uses `ADD COLUMN` only on shared tables (`calendar_events`) and preserves existing rows cleanly.
- [x] All verification suites pass: Rust (`cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, `cargo audit`, OpenAPI export), Web (`npm run typecheck`, `npm test` including `uiContract.test.ts` and `uiCopy.test.ts`, `npm run build`), Scripts (`shellcheck`), E2E (`E2E_PORT=18200`), and PII/secret scan.

## Docs Impact

- **New:** `docs/adr/ADR-010-radicale-caldav.md`
- **Updated:** `docs/architecture.md` (topology, Radicale service, Tailscale expose instructions, CalDAV bidirectional sync), `docs/trust.md` (Radicale auth/network/untrusted-data boundaries), `.env.example` (Radicale/CalDAV placeholders only), and at archive time `project/evolution.md` & `project/STATE.md`.
