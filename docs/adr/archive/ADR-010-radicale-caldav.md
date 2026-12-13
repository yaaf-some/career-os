# ADR-010: Apple Calendar & Reminders via Radicale CalDAV

- **Status:** Accepted (2026-12-02, EVO-26). See `project/changes/EVO-26-radicale-caldav/spec.md`.

## Context

Career OS originally synced interviews and follow-up reminders with Google Calendar. Keeping the Google OAuth app in Testing mode forces weekly re-authentication and subjects every reminder write to external rate limits and confirmation friction, even when creating local interview prep blocks or snoozing follow-ups. Meanwhile, daily scheduling on macOS and iOS centers on Apple Calendar and Apple Reminders.

Replacing Google Calendar with a self-hosted CalDAV server on the tailnet lets interviews and follow-up tasks sync natively with Apple Calendar (`VEVENT`) and Apple Reminders (`VTODO`), stay completely offline-resilient when syncing between containers, and keep schedule data strictly on owner-controlled hardware.

## Decision

1. **Containerized Radicale on OrbStack (`docker-compose.yml`):**
   - Run the upstream Radicale image pinned by digest (`ghcr.io/kozea/radicale:3.9.2@sha256:c74545ef669a3166646ec13438a31b5d0bfff198d8ba7ecd214c0a5f40f03fb4`) with `read_only: true`, `/tmp` `tmpfs` (`uid=1000,gid=1000,mode=0700`), `cap_drop: [ALL]`, `no-new-privileges:true`, dedicated `radicale_data` volume, and loopback-only binding (`127.0.0.1:${RADICALE_HOST_PORT:-5232}:5232`).
   - Authentication uses bcrypt `htpasswd` managed idempotently by `scripts/radicale-init.sh` with `rights.type = owner_only`.
   - `app` does **not** `depends_on` `radicale`: all local reminder and follow-up writes commit to SQLite first and flush on the next sync if Radicale is unconfigured or unreachable.
   - For Apple devices, the owner exposes `127.0.0.1:5232` over Tailscale HTTPS (`tailscale serve --bg --https=5232 http://127.0.0.1:5232`) and adds one CalDAV account in macOS/iOS Internet Accounts. Inside Compose, `app` talks to `http://radicale:5232`.

2. **Separate `VEVENT` and `VTODO` collections for Apple compatibility:**
   - Apple Calendar and Apple Reminders require distinct collections with narrow `C:supported-calendar-component-set` XML properties: `/<username>/interviews/` (`VEVENT`) and `/<username>/followups/` (`VTODO`).
   - `CaldavClient::ensure_collections()` checks both paths via `PROPFIND` (`Depth: 0`) and creates any missing collection via `MKCALENDAR`.

3. **Pure-Rust iCalendar & XML parsing (`crates/api/src/integrations/caldav/`):**
   - **Crate choices (`AGENTS.md` rule 7):** `icalendar = "0.17.17"` (MIT OR Apache-2.0, `parser` + `chrono-tz` features) for RFC 5545 `VEVENT`/`VTODO`/`VALARM` rendering and `TZID`/`VALUE=DATE` UTC normalization; `roxmltree = "0.21.2"` (MIT OR Apache-2.0) for read-only WebDAV `207 Multi-Status` XML parsing with strict `<!DOCTYPE>`/XXE refusal; existing `reqwest` for HTTP (`PROPFIND`, `REPORT`, `MKCALENDAR`, `If-Match`, 15 s timeout, 16 MiB cap).
   - **EVO-27a `VALARM` hook:** `EventSpec` and `TodoSpec` accept `alarms: Vec<AlarmSpec>`, rendered as RFC 5545 `VALARM` sub-components (`ACTION:DISPLAY`) when non-empty. EVO-26 supplies empty `default_alarms()` so EVO-27a can enable Apple notifications without changing CalDAV HTTP/XML/sync code.

4. **Additive schema & bidirectional sync (`0014_caldav_radicale.sql`, `crates/api/src/sync/caldav.rs`):**
   - Shared `calendar_events` uses `ALTER TABLE ... ADD COLUMN` only (`caldav_uid`, `caldav_href`, `caldav_etag`, `location`, `source` defaulting to `'gcal'` for historical rows, `sync_state`, `updated_at`), populating `gcal_event_id = "caldav:" || caldav_uid` to satisfy `0001_init.sql` uniqueness without rebuilding a shared table.
   - New tables `caldav_todos` and `caldav_sync_runs`, plus `sync_cursors` `getctag` keys (`caldav_events_ctag`, `caldav_todos_ctag`), support incremental `PROPFIND`/`REPORT` pulls and dedicated `caldav_sync_lock` synchronization every `CALDAV_SYNC_INTERVAL_MINUTES` (default 15, clamped `1..=1440`).
   - Writes immediately attempt best-effort push and fall back to `'pending_push'` / `'pending_delete'` on failure; `412 Precondition Failed` pulls the newer remote state, preferring `STATUS:COMPLETED` and newer timestamps (`remote_modified_at` vs `local_updated_at`). Remote deletions prune only `source = 'caldav' AND sync_state = 'synced'` rows.

5. **Google Calendar teardown & untrusted-data boundary:**
   - Removed Google Calendar client/sync (`integrations/calendar.rs`, `sync/calendar.rs`, `AppState.calendar`), `/calendar-reminder` `Confirm` / `outside_writes::Kind::Event` calls, and Google Calendar links/dialogs in the web UI while keeping shared Google OAuth, Gmail, and Drive intact.
   - Strings parsed from Radicale (`SUMMARY`, `DESCRIPTION`, `LOCATION`, `UID`) are treated as untrusted plain text: rendered without HTML, matched only via deterministic string matching (`sync::link::match_event`), and never sent to any AI prompt.

## Consequences

**Positive**

- Follow-up snoozes/completions and interview/prep events sync natively with Apple Calendar and Apple Reminders across macOS and iOS.
- Local reminder edits no longer depend on Google OAuth 7-day sessions or external rate limits, and stay writable when Radicale is offline.
- `VALARM` structure is in place cleanly for EVO-27a push alerts.

**Trade-offs and residual risks**

- Apple clients require TLS on the CalDAV endpoint; the owner must expose port `5232` via `tailscale serve --bg --https=5232 http://127.0.0.1:5232` on the host.
- Single-user ownership (`rights.type = owner_only`) assumes all events and reminders synced through the configured Radicale account belong to the workspace owner.
- Historical `'gcal'` rows remain read-only in `calendar_events` unless deleted locally via `DELETE /api/calendar-events/{id}`.
