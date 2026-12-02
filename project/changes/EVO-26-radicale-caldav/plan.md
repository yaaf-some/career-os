# EVO-26 plan: Apple Calendar & Reminders via Radicale CalDAV

**Status:** Approved (`spec.md` approved by owner 2026-12-02).
**Branch:** `feat/EVO-26-radicale-caldav` from `main` after the seams refactor PR (`refactor/evo-25-27-seams`) lands.

## Execution Rules

- **Build slot:** Always set `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b` for all `cargo` commands (leave `slot-a` free).
- **Isolated Compose project:** All container verification MUST use `docker compose -p career-os-evo26` with non-default host ports (e.g. `RADICALE_HOST_PORT=18232`, `CAREER_OS_HOST_PORT=18280` or compose override) and its own volumes—**never** `-p career-os`, and never touch ports `8080` or `8787`.
- **Isolated E2E port:** Run Playwright E2E with `E2E_PORT=18200` (scanner automatically uses `19200`).
- **Google teardown boundary:** Remove ONLY Google Calendar consumers (`integrations/calendar.rs`, post-seams `sync/calendar.rs`, `AppState.calendar`, `/calendar-reminder` Google implementation, `Kind::Event` calls, and Google Calendar links/copy). Do **not** delete shared Google OAuth (`google_auth.rs`, `auth.rs`), `outside_writes.rs`, `confirm.rs`, `GOOGLE_CLIENT_*`, Gmail sync/drafts, or Drive/Docs sync.
- **Stop for owner (`AGENTS.md` rule 6):** Do not edit live `.env`, configure host `tailscale serve`, or deploy `-p career-os`. Leave host Tailscale/Apple setup steps in the final handoff for the owner.
- **PII & secret hygiene:** Only use placeholders (`you@example.com`, `your-mac-mini.your-tailnet.ts.net`, `demo_user`). Scan all tracked/untracked files before committing.

## Pre-flight Check (before Step 1)

Verify the seams refactor has landed on `main` and confirm exact post-seams module names (`sync/gmail.rs`, `sync/calendar.rs`, `sync/drive_docs.rs`, calendar reminder route module `routes/calendar.rs`, `config.rs` sub-structs, `ConnectionsSection`). Adjust path references in Steps 5–9 only if the merged seams PR chose a slightly different module filename.

## Tasks

### Step 1: Verify Radicale digest, hardening, and Rust crate versions (no repo edits)
- Inspect multi-arch manifest for the latest stable Radicale release (`docker buildx imagetools inspect ghcr.io/kozea/radicale:stable` and check the matching `Major.Minor.Patch` tag digest for `linux/arm64` + `linux/amd64`).
- Run a one-shot Trivy scan (`aquasecurity/trivy` or CI check) on the candidate digest (`CRITICAL,HIGH`, `--ignore-unfixed`) to confirm zero blocking CVEs.
- Smoke-test the container hardening flags in scratch (`--read-only --tmpfs /tmp:uid=1000,gid=1000,mode=0700 --cap-drop ALL --security-opt no-new-privileges:true`) and verify:
  - Container runs as UID `1000:1000`.
  - Bundled `/app/bin/python` includes `bcrypt` for htpasswd generation.
  - Exact healthcheck response code on `http://127.0.0.1:5232/.web/` (`200`/`302`/`401`).
- Confirm latest compatible crate versions, licenses (`MIT OR Apache-2.0`), minimal features, and `cargo audit` status for `icalendar` (`0.17.x`) and `roxmltree` (`0.21.x`), and inspect `icalendar::Alarm` / `Trigger` APIs for `VALARM`.
- Record resolved image tag/digest and crate pins in `spec.md` / PR description.

### Step 2: Radicale service, Compose hardening, bootstrap script, and CI Trivy gate
- **Files:**
  - `docker-compose.yml`
  - `deploy/radicale/config` (new)
  - `scripts/radicale-init.sh` (new)
  - `.env.example`
  - `.github/workflows/ci.yml`
- **Details:**
  - Create `deploy/radicale/config` (`[server] hosts = 0.0.0.0:5232`, `[auth] type = htpasswd`, `htpasswd_filename = /var/lib/radicale/users`, `htpasswd_encryption = bcrypt`, `[rights] type = owner_only`, `[storage] filesystem_folder = /var/lib/radicale/collections`, `[web] type = internal`).
  - Add `radicale` service + `radicale_data` volume to `docker-compose.yml` using the digest-pinned `ghcr.io/kozea/radicale:<version>@sha256:<digest>`, `read_only: true`, `tmpfs: ["/tmp:uid=1000,gid=1000,mode=0700"]`, `cap_drop: [ALL]`, `security_opt: ["no-new-privileges:true"]`, `ports: ["127.0.0.1:${RADICALE_HOST_PORT:-5232}:5232"]`, `./deploy/radicale/config:/etc/radicale/config:ro`, `radicale_data:/var/lib/radicale`, and healthcheck (`200`/`302`/`401` on `/.web/`). Do **not** add `depends_on: radicale` to `app`.
  - Pass `RADICALE_URL`, `RADICALE_USERNAME`, `RADICALE_PASSWORD`, `RADICALE_EVENTS_COLLECTION`, `RADICALE_TODOS_COLLECTION`, `RADICALE_PUBLIC_URL`, and `CALDAV_SYNC_INTERVAL_MINUTES` to `app` in `docker-compose.yml` and document placeholder entries in `.env.example` (preserving `GOOGLE_*` and `OUTSIDE_WRITE_LIMIT_*`).
  - Write idempotent `scripts/radicale-init.sh` (modeled on `scripts/garage-init.sh`, honoring `CAREER_OS_COMPOSE_PROJECT`, reading `RADICALE_USERNAME`/`RADICALE_PASSWORD` from env/`.env`, piping password via stdin to `/app/bin/python` with `bcrypt` to write `/var/lib/radicale/users` mode `0600`, verifying authenticated `PROPFIND` returns `207`, never printing secrets).
  - Update `.github/workflows/ci.yml` `docker-thirdparty` job to extract the digest-pinned `ghcr.io/kozea/radicale:...@sha256:...` ref from `docker-compose.yml` and scan it with `aquasecurity/trivy-action` (`CRITICAL,HIGH`, `ignore-unfixed: true`, `exit-code: "1"`).
- **Verify:**
  - `ALLOWED_TAILSCALE_USER=you@example.com docker compose config -q`
  - `shellcheck scripts/radicale-init.sh scripts/garage-init.sh scripts/restore-drill.sh scripts/backup-db.sh`
  - Isolated compose smoke test:
    ```bash
    RADICALE_HOST_PORT=18232 docker compose -p career-os-evo26 up -d radicale
    CAREER_OS_COMPOSE_PROJECT=career-os-evo26 RADICALE_USERNAME=demo_user RADICALE_PASSWORD=demo-pass-change-me scripts/radicale-init.sh
    # Repeat idempotency check
    CAREER_OS_COMPOSE_PROJECT=career-os-evo26 RADICALE_USERNAME=demo_user RADICALE_PASSWORD=demo-pass-change-me scripts/radicale-init.sh
    ```

### Step 3: Migration `0014_caldav_radicale.sql` & `CaldavConfig`
- **Files:**
  - `crates/api/migrations/0014_caldav_radicale.sql` (new)
  - `crates/api/src/config.rs`
- **Details:**
  - Write additive-only migration `0014_caldav_radicale.sql`:
    - `ALTER TABLE calendar_events` adding `caldav_uid`, `caldav_href`, `caldav_etag`, `location`, `source TEXT NOT NULL DEFAULT 'gcal'`, `sync_state TEXT NOT NULL DEFAULT 'synced'`, `updated_at`, plus `uq_calendar_events_caldav_uid` partial unique index and `idx_calendar_events_source`.
    - Create `caldav_todos` and `caldav_sync_runs` tables with appropriate indexes (no rebuilding of `calendar_events`, `applications`, or `sync_runs`).
  - Add `CaldavConfig` struct to `crates/api/src/config.rs` (custom `Debug` redacting `password`), `from_env` / `from_lookup`, `is_configured()`, interval clamping (`1..=1440`, default `15`), URL validation in `validate_startup` (non-blocking warning/problem flag if malformed, keeping CalDAV off rather than blocking boot).
- **Verify:**
  - `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo test -p career-os-api config`
  - `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo test -p career-os-api db::`

### Step 4: CalDAV Client & iCalendar (`VEVENT`/`VTODO` + `VALARM` hook) Module
- **Files:**
  - `Cargo.toml` (if workspace dep), `crates/api/Cargo.toml`, `Cargo.lock`
  - `crates/api/src/integrations/caldav/mod.rs` (new)
  - `crates/api/src/integrations/caldav/ics.rs` (new)
  - `crates/api/src/integrations/caldav/xml.rs` (new)
  - `crates/api/src/integrations/mod.rs`
- **Details:**
  - Add `icalendar` (`0.17.x`) and `roxmltree` (`0.21.x`) to `crates/api/Cargo.toml`.
  - Implement `ics.rs`:
    - `AlarmSpec`, `EventSpec`, `TodoSpec`, `EventKind`, `ParsedEvent`, `ParsedTodo`, `default_alarms()` (returns `Vec::new()` in EVO-26; explicit extension point for EVO-27a).
    - `render_event_ics` & `render_todo_ics` (emitting RFC 5545 `VEVENT`/`VTODO` + `VALARM` entries when `alarms` is non-empty + `X-CAREEROS-KIND` / `X-CAREEROS-JOB-ID`).
    - `parse_calendar_ics` handling UTC, `TZID`, `VALUE=DATE`, `STATUS:CANCELLED`/`COMPLETED`, `DUE`/`DTSTART` fallbacks, and UTC RFC 3339 normalization.
  - Implement `xml.rs`:
    - XML templates for `MKCALENDAR` (`supported-calendar-component-set` = `VEVENT` or `VTODO`), `PROPFIND` (Depth 0 `getctag`, Depth 1 `getetag`), and `REPORT` (`calendar-multiget`).
    - `roxmltree`-based parser for `207 Multi-Status` responses (XXE/DTD-safe).
  - Implement `mod.rs` (`CaldavClient`):
    - `ensure_collections()`, `get_ctag()`, `list_etags()`, `fetch_multiget()`, `put_ics()` (with `If-Match` / `If-None-Match` and `412` conflict typing), `delete_ics()`, 15 s timeouts, 16 MiB body cap, redacted `Debug`.
  - Add unit tests in `ics.rs`, `xml.rs`, and loopback Axum CalDAV mock tests in `caldav/mod.rs` covering `VEVENT`, `VTODO`, `VALARM` rendering when `AlarmSpec` is supplied, `TZID`/all-day normalization, `MKCALENDAR` XML, `412` precondition conflict, and `roxmltree` namespace parsing.
- **Verify:**
  - `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo test -p career-os-api integrations::caldav`
  - `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo audit`

### Step 5: Bidirectional CalDAV Sync Engine & Linking
- **Files:**
  - `crates/api/src/sync/caldav.rs` (new)
  - `crates/api/src/sync/link.rs`
  - `crates/api/src/sync/mod.rs`
  - `crates/api/src/sync/calendar.rs` (DELETE Google Calendar sync module)
- **Details:**
  - Update `sync/link.rs` to add `relink_caldav` (linking unlinked `calendar_events` and `caldav_todos` with `link_source = 'auto'` via `match_event`, preserving manual links).
  - Implement `sync/caldav.rs`:
    - `push_event_best_effort`, `push_todo_best_effort`, `delete_event_best_effort`, `delete_todo_best_effort` (leaving `'pending_push'` / `'pending_delete'` on failure so local writes never fail when Radicale is down).
    - `sync_caldav(state)` (acquires `caldav_sync_lock`, records `caldav_sync_runs` row, backfills active `next_followup_at` rows missing a `caldav_todos` entry, flushes dirty items, skips unchanged collections via `sync_cursors` ctags, pulls changed `VEVENT`s and `VTODO`s, reconciles Apple Reminders `COMPLETED` -> `next_followup_at = NULL` + `followup_count += 1` + `job_events`, reconciles `DUE` edits and remote deletions, prunes deleted `source = 'caldav'` events while keeping `'gcal'` rows intact).
  - Delete post-seams `crates/api/src/sync/calendar.rs` and update `sync/mod.rs`.
  - Add comprehensive loopback mock Radicale tests covering push, pull, ctag skip, remote edit, Apple Reminders `COMPLETED`, conflict (`412`), offline recovery, and legacy `'gcal'` row preservation.
- **Verify:**
  - `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo test -p career-os-api sync::`

### Step 6: Wire `AppState`, Scheduler, Routes & Remove Google Calendar Consumers
- **Files:**
  - `crates/api/src/integrations/calendar.rs` (DELETE)
  - `crates/api/src/integrations/mod.rs`
  - `crates/api/src/state.rs`
  - `crates/api/src/scheduler.rs`
  - `crates/api/src/routes/calendar.rs` (post-seams calendar-reminder route module)
  - `crates/api/src/routes/caldav.rs` (new)
  - `crates/api/src/routes/tracker.rs`
  - `crates/api/src/routes/workspace/followups.rs`
  - `crates/api/src/routes/workspace.rs`
  - `crates/api/src/routes/jobs.rs`
  - `crates/api/src/routes/contacts.rs`
  - `crates/api/src/routes/triage.rs`
  - `crates/api/src/routes/mod.rs`
  - `crates/api/src/main.rs`
  - `crates/api/src/lib.rs` (and any tests referencing `AppState.calendar` or `Kind::Event` in `comms.rs`, `workspace.rs`, `contacts/tests.rs`)
- **Details:**
  - Delete `integrations/calendar.rs` and replace `AppState.calendar` with `caldav: CaldavClient` + `caldav_sync_lock: Arc<tokio::sync::Mutex<()>>`; update `AppState::for_test` and `main.rs`.
  - In `scheduler.rs`, add periodic CalDAV sync loop (`CALDAV_SYNC_INTERVAL_MINUTES` when `state.caldav.is_configured()`), alongside existing Gmail sync (untouched).
  - Update `routes/calendar.rs` (`POST /api/jobs/{id}/calendar-reminder`): remove `Confirm`, `outside_writes::ensure_google_writes`, `outside_writes::reserve_keyed(..., Kind::Event, ...)`, and `GOOGLE_*` errors; add optional `location`; persist `interview`/`prep` as `calendar_events` (`source = 'caldav'`) + push `VEVENT`, and `followup` as `applications.next_followup_at` + `caldav_todos` + push `VTODO`. Add `DELETE /api/calendar-events/{id}`.
  - Create `routes/caldav.rs` with `GET /api/caldav/status` and `POST /api/sync/caldav`, register in `routes/mod.rs` and OpenAPI.
  - Wire `routes/tracker.rs` (`patch_tracker`) and `routes/workspace/followups.rs` (`complete_follow_up`) to update `caldav_todos` and trigger best-effort Radicale `VTODO` push/delete.
  - Update `routes/jobs.rs` (`CalendarEventRecord` adds `location`, `source`, `sync_state`), `routes/workspace.rs` (`TodayAgendaItem` adds `location`), `routes/triage.rs` (`REMOVE_UNTOUCHED_TRIAGE_APPLICATION` guards against `caldav_todos`), and `routes/contacts.rs` (stop returning Google `html_link` on new CalDAV timeline items; keep `url: None` for CalDAV).
  - Update Rust tests and regenerate `web/src/__tests__/fixtures/{today,jobs}.json` via `UPDATE_FIXTURES=1` if response schemas gained fields.
  - Verify `rg -n "CalendarClient|sync::calendar|Kind::Event" crates/` returns zero matches (except the inert `Kind::Event` variant inside `outside_writes.rs` itself for legacy rows).
- **Verify:**
  - `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo fmt --check`
  - `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo clippy --all-targets -- -D warnings`
  - `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo test`
  - `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo run --bin career-os-api -- --export-openapi /tmp/openapi-evo26.json && python3 -m json.tool /tmp/openapi-evo26.json > /dev/null`

### Step 7: Web UI — CalDAV Settings Card, Activity/Today Updates & Google Calendar Removal
- **Pre-step (required by `project/evolution.md`):** Run `npx -y modern-web-guidance@latest search "settings connection form sync status"` and review applicable guides before editing `web/`.
- **Files:**
  - `web/src/api/types.ts`, `web/src/api/jobs.ts`, `web/src/api/queries.ts`, `web/src/api/client.ts`, `web/src/api/demoData.ts`
  - `web/src/features/settings/connections/CaldavCard.tsx` (new)
  - `web/src/features/settings/connections/caldav.ts` (new, hooks/types for `/api/caldav/status` & `/api/sync/caldav`)
  - `web/src/features/settings/connections/ConnectionsSection.tsx` (post-seams modularized connections section)
  - `web/src/features/settings/connections/GoogleCard.tsx`
  - `web/src/components/GoogleSyncPanel.tsx`
  - `web/src/components/CommandPalette.tsx`
  - `web/src/components/paletteTargets.ts`
  - `web/src/features/job/activity/ReminderCard.tsx`
  - `web/src/features/job/activity/TimelineCard.tsx`
  - `web/src/features/job/activity/api.ts`
  - `web/src/features/today/TodayView.tsx`
  - `web/src/features/today/FollowUps.tsx`
  - `web/src/features/today/links.ts`
  - `web/src/features/profile/GoogleShortcuts.tsx`
- **Details:**
  - Build `CaldavCard.tsx` using `InsetGroup`, `Button`, `Badge`, `Notice`, and `bg-raised` well (strictly obeying `AGENTS.md` UI Design Contract: semantic tokens only, no nested cards, 4/8px grid, sentence case, accessible labels). Display status, last sync counts/errors, `"Sync now"` button, and Apple Calendar/Reminders CalDAV setup instructions (`publicUrl` or placeholder hint, collection names, zero secrets).
  - Update `ReminderCard.tsx` & `activity/api.ts`: remove Google `ConfirmDialog`, `confirmedWrite`, and Google Calendar `OutsideLink`; add optional plain-text `location` field (`interview`/`prep`), show CalDAV sync badge, and distinguish Apple Calendar (`VEVENT`) vs Apple Reminders (`VTODO`).
  - Update `TodayView.tsx`, `FollowUps.tsx`, `links.ts`, `TimelineCard.tsx`, `GoogleShortcuts.tsx`, `GoogleCard.tsx`, `GoogleSyncPanel.tsx`, `CommandPalette.tsx`, and `paletteTargets.ts` to remove all Google Calendar links/shortcuts/copy and add CalDAV sync command + Settings target.
  - Update `demoData.ts` (`googleScopes`, demo CalDAV status) so `VITE_DEMO_MODE=true` builds cleanly.
- **Verify:**
  - `cd web && npm run typecheck && npm test && npm run build`

### Step 8: Web Unit Tests & Playwright E2E Updates
- **Files:**
  - `web/src/__tests__/today.test.tsx`
  - `web/src/__tests__/activity.test.tsx`
  - `web/src/__tests__/jobsMapping.test.tsx`
  - `web/src/__tests__/caldavCard.test.tsx` (new)
  - `e2e/specs/unit-3-activity.spec.ts`
  - `e2e/specs/unit-9-today.spec.ts`
  - `e2e/specs/unit-10-files-mobile.spec.ts`
  - `e2e/specs/outside-writes.spec.ts`
- **Details:**
  - Update Vitest specs for removed `calendarLink`, removed Google confirm dialog in `ReminderCard`, updated `FollowUpRow` sync copy, and new `CaldavCard` states (unconfigured, connected/last run, sync error).
  - Verify `uiContract.test.ts`, `tokenContrast.test.ts`, `uiCopy.test.ts`, and `no-html-sinks.test.ts` pass.
  - Update Playwright specs (`unit-3-activity`, `unit-9-today`, `unit-10-files-mobile`, `outside-writes`) to remove Google Calendar assertions/428 checks on `/calendar-reminder` (keeping `/tailor` confirm tests intact for EVO-25/EVO-27b) and test CalDAV card rendering + immediate reminder submission.
- **Verify:**
  - `cd web && npm run typecheck && npm test && npm run build`
  - `cd e2e && E2E_PORT=18200 CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b npx playwright test specs/unit-3-activity.spec.ts specs/unit-9-today.spec.ts specs/unit-10-files-mobile.spec.ts specs/outside-writes.spec.ts`

### Step 9: Isolated Live-Radicale Compose Rehearsal (`-p career-os-evo26`)
- **Files:** None (runtime verification only).
- **Details:**
  - Start isolated stack:
    ```bash
    docker compose -p career-os-evo26 build app
    RADICALE_HOST_PORT=18232 RADICALE_URL=http://radicale:5232 \
      RADICALE_USERNAME=demo_user RADICALE_PASSWORD=demo-pass-change-me \
      CAREER_OS_AUTH_OPEN=true \
      docker compose -p career-os-evo26 up -d radicale app
    CAREER_OS_COMPOSE_PROJECT=career-os-evo26 RADICALE_USERNAME=demo_user RADICALE_PASSWORD=demo-pass-change-me scripts/radicale-init.sh
    ```
    *(Override `app` host port via a temporary `-f` compose override or port mapping if `8080` is occupied on the host—never collide with live `career-os` on `8080`!)*
  - Verify round-trips against the real `radicale` container:
    1. `POST /api/sync/caldav` auto-provisions `interviews` (`VEVENT`) and `followups` (`VTODO`) via `MKCALENDAR`.
    2. Create an `interview` event -> `PROPFIND`/`GET` from Radicale (`127.0.0.1:18232`) confirms valid `.ics` `VEVENT` stored on `radicale_data`.
    3. Create/snooze a follow-up -> `PROPFIND`/`GET` confirms valid `.ics` `VTODO` (`STATUS:NEEDS-ACTION`, `DUE`).
    4. `PUT` a new external `VEVENT` ("Acme onsite") directly to Radicale, and `PUT` `STATUS:COMPLETED` on the `VTODO` directly to Radicale -> run `POST /api/sync/caldav` -> verify `Today` shows `"Acme onsite"` linked to the Acme application and the follow-up is marked done (`followup_count` incremented, `next_followup_at = NULL`, `job_events` row recorded).
    5. `docker compose -p career-os-evo26 stop radicale` -> verify `app` `/healthz` stays `200`, local follow-up/reminder writes still return `200` and queue `pending_push`, then start `radicale` and sync to verify recovery.
  - Tear down isolated stack & volumes cleanly (`docker compose -p career-os-evo26 down -v`).

### Step 10: ADR-010, Architecture/Trust Docs & PII Scan
- **Files:**
  - `docs/adr/ADR-010-radicale-caldav.md` (new)
  - `docs/architecture.md`
  - `docs/trust.md`
  - `project/STATE.md` (deploy note for owner host steps)
  - `project/evolution.md` (at archive)
- **Details:**
  - Author `ADR-010-radicale-caldav.md` covering Radicale on OrbStack, separate `VEVENT`/`VTODO` collections for Apple clients, `icalendar` + `roxmltree`, `ADD COLUMN`-only migration `0014`, and the `AlarmSpec` hook for EVO-27a.
  - Update `docs/architecture.md` (diagram, Radicale service, CalDAV sync flow, owner `tailscale serve --bg --https=5232 http://127.0.0.1:5232` setup & Apple Calendar/Reminders onboarding).
  - Update `docs/trust.md` (Radicale loopback + Tailscale HTTPS + `htpasswd` bcrypt `owner_only`, Compose-internal HTTP, untrusted CalDAV plain-text handling, `roxmltree` DTD refusal).
  - Run PII/secret scan across `git diff` and all untracked files (`gitleaks` / grep for real emails, phones, personal domains, real tailnet names).
- **Verify:**
  - Run full verification gate before opening PR:
    - `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo fmt --check && CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo clippy --all-targets -- -D warnings && CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo test && CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b cargo audit`
    - `cd web && npm run typecheck && npm test && npm run build`
    - `ALLOWED_TAILSCALE_USER=you@example.com docker compose config -q`
    - `shellcheck scripts/*.sh`
    - `cd e2e && E2E_PORT=18200 CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-b npm test`
  - Open PR, add `### Modern Web Guidance` summary, confirm `CI Gate` (including `docker-thirdparty` Trivy scan on Radicale) is green, and **stop for owner** to run the live host steps (`RADICALE_*` in `.env`, `scripts/radicale-init.sh`, `tailscale serve --bg --https=5232 http://127.0.0.1:5232`, and Apple Calendar/Reminders CalDAV account enrollment on Mac & iPhone).
