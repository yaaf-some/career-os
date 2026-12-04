# EVO-27 Implementation Plan: IMAP, Apple-Native Alerting, and Final Google Teardown

- **Status:** Approved
- **Spec:** [spec.md](./spec.md)
- **Execution order:**
  1. **Prerequisite:** Wait for the seams refactor PR + **EVO-26** to merge into `main` before starting **EVO-27a**.
  2. **Phase 1 — EVO-27a:** IMAP + Apple-native alerting + Gmail consumer removal (PRs A1–A6, or logical small PRs keeping `CI Gate` green).
  3. **Gate:** Wait until **EVO-25**, **EVO-26**, and **EVO-27a** are ALL merged into `main` before starting **EVO-27b**.
  4. **Phase 2 — EVO-27b:** Final Google OAuth, `outside_writes`, `confirm.rs`, and `TOKEN_ENCRYPTION_KEY` teardown (PRs B1–B3).

---

## Ground Rules (Every PR)

- **Branch & PR hygiene:** Branch from `main`, one PR per task group, never push to `main` or force-push (`AGENTS.md` rule 6). Use your configured git author (`your-github-handle`).
- **PII & Secrets scan:** Run `rg -n` over new and untracked files before committing; use only placeholders (`you@example.com`, `imap.example.com`, `your-mac-mini.your-tailnet.ts.net`). Never commit real app passwords or VAPID keys.
- **Build slots & E2E port:** Respect the two-slot Rust build convention (`CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-{a,b}`). Run Playwright strictly on port **`18300`** (`E2E_PORT=18300`, scanner on `19300`)—never `8080`, `8787`, or `18100`.
- **Frontend guidance:** Every PR touching `web/` starts with `npx -y modern-web-guidance@latest search "<task>"` and closes with a `### Modern Web Guidance` PR section (`project/evolution.md`).
- **Rust verification:**
  ```bash
  cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
  cargo run --bin career-os-api -- --export-openapi /tmp/openapi.json && python3 -m json.tool /tmp/openapi.json > /dev/null
  ```
  Run `cargo audit` whenever `Cargo.toml` / `Cargo.lock` changes.
- **Web verification:**
  ```bash
  cd web && npm run typecheck && npm test && npm run build
  ```
- **E2E verification (port `18300`):**
  ```bash
  (cd web && npm run build)
  cd e2e && E2E_PORT=18300 npm test
  ```

---

## Phase 1: EVO-27a (Runs After EVO-26 Merges)

### Task A1: Dependencies, Config, Migration `0015`, and ADR-011
- [x] Add pinned crates to `Cargo.toml` and `crates/api/Cargo.toml`:
  - `async-imap` (`0.12`, `default-features = false`, `features = ["runtime-tokio"]`)
  - `mail-parser` (`1.0`, if not already added by EVO-18 PR 7)
  - `lettre` (`0.11`, `default-features = false`, `features = ["smtp-transport", "builder", "hostname", "tokio1", "tokio1-rustls", "ring", "webpki-roots"]`)
  - `sad-web-push` (`0.12`, `default-features = false`) + `p26` (`0.14`) replacing `web-push-native` (`0.5`) — see Execution Notes below
- [x] `crates/api/src/config.rs`, `.env.example`, `docker-compose.yml`:
  - Add `ImapConfig`, `WebPushConfig`, and `SmtpConfig` (all implementing custom redacted `Debug` so `password` and `vapid_private_key` never print).
  - Add `MAIL_SYNC_INTERVAL_HOURS` (1–168, default `12`, fallback to `GOOGLE_SYNC_INTERVAL_HOURS` when unset during 27a).
  - Add `validate_startup` checks: fail closed if `SMTP_DIGEST_ENABLED=true` without valid `SMTP_HOST`, `SMTP_FROM`, and single-email `SMTP_TO`; fail closed on invalid port or partial IMAP/VAPID key configuration.
  - Add `--generate-vapid-keys` CLI command in `crates/api/src/main.rs`.
- [x] Create `crates/api/migrations/0015_imap_and_alerting.sql`:
  - Rename leaf `gmail_threads` -> `mail_threads` + update indexes + add `message_id`, `imap_uid`, `mailbox`, `in_reply_to`, `references_header`, `provider` (backfilling existing rows `'gmail_legacy'`).
  - `ALTER TABLE email_drafts` adding `imap_uid`, `imap_message_id`, `in_reply_to`.
  - Rebuild leaf `sync_runs` (0006/0011 pattern) to allow `'mail_sync'` and `'digest_send'` in `run_type CHECK` (preserving `'gmail_sync'` for historical rows).
  - Create `push_subscriptions` and `alert_deliveries` tables.
- [x] Write `docs/adr/ADR-011-imap-drafts-and-owner-digest.md` (amending ADR-003).
- **Tests:** Migration test on a database seeded with `gmail_threads`, `email_drafts`, and `sync_runs` rows; config unit tests for redacted `Debug`, `SMTP_DIGEST_ENABLED` fail-closed checks, and VAPID key generation/parsing.
- **Verify:** Rust checks + `cargo audit` + `docker compose config`.

### Task A2: IMAP Client, Draft Append, and Gmail Consumer Removal
- [x] Create `crates/api/src/integrations/imap.rs`:
  - TLS connection via `tokio-rustls` + `webpki-roots` (plus loopback stream helper under `#[cfg(test)]`).
  - `list_special_use_mailboxes` (`\Drafts`, `\Sent`) with configurable fallbacks.
  - `fetch_inbox_and_sent` (headers + bounded plain-text snippet via `mail-parser`, `BODY.PEEK` so unread flags stay untouched, `needs_reply` computation).
  - `append_draft(&DraftMessage)` using `lettre::Message::builder()` (CR/LF stripped headers, UTF-8 plain text, optional `In-Reply-To`/`References`), appending with `\Draft \Seen` and returning `(imap_uid, message_id)` + best-effort cleanup of superseded draft UID. **No send method on `ImapClient`.**
  - `fetch_alert_messages` (size check `<= 1 MiB`, attachment rejection via `BODYSTRUCTURE`, raw bytes for `alert_mail.rs`).
- [x] Create `crates/api/src/sync/imap.rs` and delete `crates/api/src/sync/gmail.rs` and `crates/api/src/integrations/gmail.rs`.
- [x] Update `crates/api/src/state.rs`, `main.rs`, `scheduler.rs`, `integrations/mod.rs`:
  - Replace `gmail: GmailClient` on `AppState` and `AppState::for_test` with `imap: ImapClient` (or `Option<ImapConfig>`-backed client).
  - Add `mail_sync_lock` and `run_mail_sync` in `scheduler.rs` (running every `MAIL_SYNC_INTERVAL_HOURS`). For `sync_google_workspace`, keep Drive-only `sync::drive_docs` until EVO-25 merges (or return zero counts cleanly if EVO-25 is already merged, preserving `POST /api/sync/google` until EVO-27b removes `GoogleSyncPanel.tsx`).
- [x] Update `crates/api/src/routes/comms.rs`:
  - `POST /api/jobs/{id}/email-draft`: save locally first; when `confirmed: true`, append to IMAP `Drafts` via `state.imap` (removing `Confirm::require()` and `outside_writes::Kind::Draft` call; return `409 MAIL_NOT_CONFIGURED` if IMAP is unconfigured).
- [x] Update `crates/api/src/routes/workspace.rs`, `tracker.rs`, `jobs.rs`, `contacts.rs`, `triage.rs`, and `crates/api/src/sync/link.rs`:
  - Query `mail_threads`; add `POST /api/sync/mail`, `GET /api/mail/status`, `GET /api/mail-threads/unlinked`, `PUT /api/mail-threads/{id}/application`.
  - Update `TimelineItem` (`source = "mail"`), `JobDetailResponse` (`mail_threads`, `mail_draft` / compatibility fields), and `TodayReplyItem`.
- **Tests:** Loopback mock IMAP server tests covering `BODY.PEEK` read, `\Drafts` special-use discovery, `APPEND` + superseded draft cleanup, `In-Reply-To`/`References` reply threading, `needs_reply` filtering, `Sent` reply detection, `409 MAIL_NOT_CONFIGURED` keeping local draft text, and assertion that zero SMTP/send paths exist on `ImapClient`. Regenerate fixtures (`UPDATE_FIXTURES=1 cargo test -p career-os-api workspace_fixtures jobs_fixture`).
- **Verify:** Rust checks + OpenAPI export.

### Task A3: Job-Alert Emails via IMAP (`EVO-18` Integration) — DEFERRED (see Execution Notes)
- [ ] Implement `crates/api/src/discovery/sources/alert_mail.rs` (and `discovery/mail_input.rs` + `--alert-mail-check` CLI flag in `main.rs`):
  - Wire IMAP raw fetch (`<= 1 MiB`, no attachments) -> exact allowlisted sender check -> topmost `Authentication-Results` DMARC/DKIM check (`IMAP_AUTH_SERV_ID` optional) -> PII/URL scrubbing (`html5gum` via `scanner/html.rs`, stripping `IMAP_USER`, recipient headers, display names, `discovery.redact`, footers, and tracking params) -> untrusted `discovery_suggestions` (`discovered_via = 'job_alert_email'`).
  - Wire into `discovery/runner.rs` when `DISCOVERY_ENABLED=true` and `discovery.sources.job_alert_email=true`.
- **Tests:** All `EVO-18` acceptance 13 checks over IMAP fixtures (forged lower `Authentication-Results` header, missing auth header, `dmarc=fail`, attachment skipped, oversized skipped, two `From` headers refused, redacted PII never reaching suggestion/model/logs, `--alert-mail-check` output privacy assertion).
- **Verify:** Rust checks.

### Task A4: Tier 1 CalDAV `VALARM` Triggers
- [x] Populate EVO-26's `default_alarms` extension hook (`AlarmSpec { trigger_offset_minutes: i64, description: String }`) in `crates/api/src/integrations/caldav/ics.rs` and wire `EventSpec.alarms` / `TodoSpec.alarms` in `crates/api/src/routes/calendar.rs`, `routes/tracker.rs`, and `sync/caldav.rs` (`interview`: `[-60, -15]` -> `-PT60M`, `-PT15M`; `prep`: `[-15]` -> `-PT15M`; `followup` `VEVENT` & due `VTODO`: `[0]` -> `PT0S`).
- [x] Add optional `CALDAV_ALARM_INTERVIEW_MINUTES` / `CALDAV_ALARM_PREP_MINUTES` settings on `CaldavConfig` in `crates/api/src/config.rs` + `.env.example` + `docker-compose.yml`.
- **Tests:** Unit tests in `integrations/caldav/ics.rs` and `sync/caldav.rs` parsing generated `.ics` payloads for valid `BEGIN:VALARM`, `ACTION:DISPLAY`, `TRIGGER`, `DESCRIPTION` across `VEVENT` and `VTODO` kinds.
- **Verify:** Rust checks.

### Task A5: Tier 2 Built-in PWA Web Push & Tier 3 Optional SMTP Digest
- [x] Create `crates/api/src/integrations/web_push.rs` (A5a):
  - `web-push-native` VAPID ES256 signer + `aes128gcm` encryption + `reqwest` client configured with `scanner::http::PublicOnly` DNS resolver, `redirect::Policy::none()`, `https://` default port validation, and `64 KiB` response cap (test-only loopback bypass under `#[cfg(test)]`).
  - Auto-delete `push_subscriptions` on `404`/`410`, increment `failure_count` on `429`/`5xx`.
- [x] Create `crates/api/src/integrations/smtp.rs` (A5b):
  - `SmtpDigestClient` using `lettre::AsyncSmtpTransport` (`tokio1-rustls`, `ring`, `webpki-roots`), exposing **only** `send_digest(&self, digest: &MorningDigest)` addressed exclusively to `self.to` (`SMTP_TO`).
  - Plain-text `MorningDigest` builder summarizing replies needing response, today's events, due follow-ups, and top new high-fit matches (no raw email bodies or JD prose).
- [x] Create `crates/api/src/routes/alerts.rs` (A5a; `POST /api/alerts/digest/test` moves to A5b with the digest):
  - `GET /api/alerts/status`
  - `PUT /api/alerts/preferences`
  - `POST /api/alerts/push/subscribe`
  - `DELETE /api/alerts/push/subscriptions/{id}`
  - `POST /api/alerts/push/test`
  - `POST /api/alerts/digest/test`
- [x] Wire scheduler dispatches (`crates/api/src/scheduler.rs`). A5a: push dispatch. A5b: the daily digest clock:
  - Push dispatch hooks after IMAP sync (unread replies), hourly scoring (high-fit matches), and periodic check for upcoming interviews (`<= 60m`) & due follow-ups, all deduplicated via `alert_deliveries`.
  - Daily UTC clock trigger for `SMTP_DIGEST_UTC` deduplicated via `('smtp_digest', 'digest:YYYY-MM-DD')`.
- [x] Update `crates/api/src/middleware/security_headers.rs` (A5a):
  - Change `worker-src 'none'` -> `worker-src 'self'`.
  - If `require-trusted-types-for 'script'` / `trusted-types` remain active in `APP_CSP`, add explicit `career-os-sw` alongside EVO-25's policy (`trusted-types editor-paste career-os-sw`); preserve EVO-25's fallback unchanged if already applied.
- **Tests:** Push endpoint SSRF refusal (loopback, RFC 1918, tailnet `100.64.0.0/10`, `http://`, redirect); mock push receiver asserting `410` deletes subscription and `alert_deliveries` prevents duplicates; SMTP `AsyncStubTransport` test asserting recipient is strictly `SMTP_TO` and digest never runs twice in one UTC day; CSP header unit tests.
- **Verify:** Rust checks + OpenAPI export.

### Task A6: Web Push Service Worker, Apple Mail & Alerts UI, and E2E
- [x] Start with `npx -y modern-web-guidance@latest search "web push service worker ios pwa"`.
- [x] Add `web/public/sw.js` (minimal `push` -> `showNotification` + safe relative-URL `notificationclick`).
- [x] Add `web/src/lib/push.ts` (Trusted Types `career-os-sw` policy, feature detection, iOS standalone detection, user-gesture `Notification.requestPermission()` + `pushManager.subscribe()`).
- [x] Update Apple Mail UI surfaces (`EmailDraftCard.tsx`, `ThreadsCard.tsx`, `TodayView.tsx`, `TimelineCard.tsx`, `kinds.ts`, `PipelineView.tsx`, `ArchiveControls.tsx`, `web/src/api/*`) to use `mail_threads` / `mail_draft` / `/api/mail-threads/*`, remove `mail.google.com` links, and use Apple Mail Drafts copy.
- [x] Add `MailCard` + `MailSyncPanel` + `AlertsCard` (plus `mail.ts` / `alerts.ts` connection hooks) in `web/src/features/settings/connections/` and wire into `ConnectionsSection.tsx` / `SettingsView.tsx` using `InsetGroup`, `Button`, `Badge`, `Notice`, and `bg-raised` wells per **EVO-22 UI Design Contract** (IMAP sync status, manual **Sync mail now**, Web Push enable/disable/test with iOS Home Screen instructions, alert preference toggles, and SMTP digest status/test button), plus `CommandPalette.tsx` / `paletteTargets.ts` entries (`settings-mail-alerts`, `"Sync Apple Mail"`).
- [x] Update Vitest suites (`workspace.test.tsx`, `activity.test.tsx`, `today.test.tsx`, `jobsMapping.test.tsx`) + add Vitest tests for `MailCard`, `AlertsCard`, and `push.ts` Trusted Types policy; verify `uiContract.test.ts`, `tokenContrast.test.ts`, `uiCopy.test.ts`, and `no-html-sinks.test.ts`.
- [x] Update Playwright specs (`unit-3-activity.spec.ts`, `unit-9-today.spec.ts`) for `/api/mail-threads/*` and IMAP Drafts copy, and add push/alerts Settings E2E coverage (mocking browser `Notification`/`PushManager` or testing `/api/alerts/status` + `/sw.js` 200 OK).
- **Verify:**
  ```bash
  cd web && npm run typecheck && npm test && npm run build
  cd ../e2e && E2E_PORT=18300 npm test
  ```
- **Manual check:** Walk the [iOS Safari PWA Web Push Checklist](#ios-safari-pwa-web-push-checklist) below + light/dark desktop and iPhone PWA review. End PR with `### Modern Web Guidance`.

---

## Phase 2: EVO-27b (Amended 2026-12-03 — Requires Owner Approval Before Execution)

- **Pre-flight check:** Confirm EVO-25, EVO-26, EVO-27a, EVO-29, and EVO-31 are on `main`, and verify live `integration_config` key source (`SECRETS_KEY`, `TOKEN_ENCRYPTION_KEY`, or `{DATA_DIR}/secrets.key` — never drop decryption support for live sealed secrets).

### Task B1: Backend Google OAuth, `outside_writes`, and `confirm.rs` Removal
- [x] Delete `crates/api/src/integrations/google_auth.rs`, `crates/api/src/outside_writes.rs`, and `crates/api/src/middleware/confirm.rs` (**keep** `crates/api/src/crypto.rs`, `crates/api/src/secrets.rs`, and `aes-gcm` for EVO-29 `integration_config`).
- [x] Update `crates/api/src/integrations/mod.rs`, `middleware/mod.rs`, `routes/mod.rs`.
- [x] Update `crates/api/src/middleware/auth.rs`: remove `GOOGLE_CALLBACK_PATH` (`/api/auth/google/callback`) and the `exempt_local_callback` auth bypass.
- [x] Update `crates/api/src/routes/auth.rs`: delete `/api/auth/google/*` handlers and schemas; update `MeResponse` to remove `google_connected`; update `openapi.rs` tag description.
- [x] Update `crates/api/src/routes/workspace.rs`, `scheduler.rs`, `state.rs`, `main.rs`, `config.rs`, `error.rs`, `routes/jobs.rs`, `lib.rs`, `routes/tailor.rs`:
  - Remove `AppState.cipher`, Google `TokenCipher` init in `main.rs`, `AppState.sync_lock`, `AppState.google_userinfo_url`, `google_access_token`, `POST /api/sync/google`, `sync_google_workspace`, `sync_google_now`, `run_google_sync`, `GoogleConfig`, `OutsideWriteLimits`, `GOOGLE_*` (including `IMAP_SYNC_INTERVAL_HOURS`'s `GOOGLE_SYNC_INTERVAL_HOURS` fallback and `self.google.validate()?`), `EXEMPT_LOCAL_GOOGLE_CALLBACK`, `GOOGLE_WRITES_ENABLED`, and `gmail_draft_id` from `EmailDraftRecord`.
  - **Keep** `SecretStore` fallback reading `config.token_encryption_key` (`TOKEN_ENCRYPTION_KEY` / `CAREER_OS_TOKEN_KEY`) so live DB secrets (`caldav`, `mail`, `smtp`) continue decrypting; keep `RateLimitedCode` in `error.rs` (used by `UNLOCK_RATE_LIMITED`; remove unused `PreconditionRequiredCode`).
  - Verify `crates/api/src/middleware/csrf.rs` (`X-CareerOS-Client`) remains active and unchanged.
- [x] Create `crates/api/migrations/0017_drop_google_tables.sql` (`0016` is taken by `0016_onboarding.sql`):
  - `DROP TABLE IF EXISTS oauth_tokens;`
  - `DROP TABLE IF EXISTS outside_writes;`
  - Rebuild leaf `email_drafts` without `gmail_draft_id` (preserving columns, `ON DELETE CASCADE` FK to `applications`, and recreating `uq_email_drafts_application_id`).
  - Clean `sync_cursors` (`google_oauth_state`) and `settings` (`google_drive_*`, `drive_output_folder_name`). Leave historical `sync_runs` (`'gmail_sync'`), `mail_threads` (`provider = 'gmail_legacy'`), and parent `applications.gmail_thread_id` untouched.
- [x] Clean `docker-compose.yml`, `.env.example`, `e2e/run-local.sh` (remove `GOOGLE_*`, `OUTSIDE_WRITE_*`, `GOOGLE_WRITES_ENABLED`; document `SECRETS_KEY` while preserving `TOKEN_ENCRYPTION_KEY` env passthrough for existing live DBs).
- **Tests:** Verify `0017` migration on a seeded database (preserving `email_drafts`, `mail_threads`, `jobs`, `applications`, `push_subscriptions`); update `db.rs`, `routes/auth.rs`, `routes/jobs.rs`, `lib.rs`; verify `csrf.rs` still rejects missing `X-CareerOS-Client` and cross-site writes with `403`.
- **Verify:** Rust checks + OpenAPI export + `cargo audit` + `docker compose config`.

### Task B2: Frontend & E2E Final Google Teardown
- [x] Start with `npx -y modern-web-guidance@latest search "settings connections cleanup"` (optional per `AGENTS.md` §9; teardown removes legacy components only).
- [x] Delete `web/src/components/GoogleAuthPill.tsx`, `web/src/components/GoogleSyncPanel.tsx`, `web/src/features/settings/connections/GoogleCard.tsx`, `GoogleCallbackNotice.tsx`, `OutsideWritesCard.tsx`, `outsideWrites.ts`, `google.ts`, `api.ts`, `web/src/__tests__/confirmedWrite.test.ts` (replace with `apiCore.test.ts`), and `web/src/__tests__/commuteAndAuth.test.tsx`.
- [x] Update `web/src/components/AppShell.tsx`, `AlertBanner.tsx`, `StatusFooter.tsx`, `CommandPalette.tsx` (remove `"Sync Google"` and `"google"` keyword), `paletteTargets.ts` (`settings-google`), `web/src/features/settings/SettingsView.tsx`, and `ConnectionsSection.tsx` (retain `CaldavCard`, `MailCard`, `AlertsCard`).
- [x] Remove `confirmedWrite` / `newIdempotencyKey` from `web/src/api/core.ts` and `saveEmailDraft` in `client.ts` (keep `'X-CareerOS-Client': 'web'`); add `web/src/__tests__/apiCore.test.ts` testing `X-CareerOS-Client` header injection.
- [x] Clean `web/src/api/client.ts`, `queries.ts`, `types.ts`, `demoData.ts`, and `web/src/features/job/activity/api.ts` of Google OAuth/sync/error helpers (`describeGoogleError`, `GoogleAuth*Response`).
- [x] Update `web/src/__tests__/primitivesAndShell.test.tsx`, `profilePanel.test.tsx`, and `workspace.test.tsx` to drop Google OAuth mocks and props.
- [x] **E2E cleanup without losing Mail Draft coverage:** move the two Apple Mail Draft tests from `e2e/specs/outside-writes.spec.ts` into `e2e/specs/alerts-mail.spec.ts` (or `e2e/specs/mail-drafts.spec.ts`) dropping `outside-writes` checks, then delete `e2e/specs/outside-writes.spec.ts`; remove `/api/auth/google/*` mocks and the Google card test from `e2e/specs/unit-10-files-mobile.spec.ts` and point the density test button locator to `settings-caldav-card`; rename `mockGoogle` / `unit3-google-` in `e2e/specs/unit-9-today.spec.ts` & `unit-3-activity.spec.ts`; regenerate `web/src/__tests__/fixtures/*.json`.
- **Verify:**
  ```bash
  cd web && npm run typecheck && npm test && npm run build
  cd ../e2e && E2E_PORT=18300 npm test
  ```
  End PR with `### Modern Web Guidance`.

### Task B3: Documentation Sync & Archive
- [ ] Update `docs/trust.md`, `docs/architecture.md`, `docs/glossary.md`, `docs/adr/ADR-013-onboarding-and-secrets.md`, `README.md`, `project/evolution.md`, and `project/STATE.md` to reflect zero Google dependencies (keeping EVO-29 `SECRETS_KEY` / fallback docs).
- [ ] Run `rg` sweep for leftover `GOOGLE_`, `X-CareerOS-Confirm`, `outside_writes`, `oauth_tokens`, `google_auth`, `confirm.rs` across `crates/`, `web/`, `e2e/`, `docker-compose.yml`, `.env.example`.
- [ ] Verify full CI Gate (`rust`, `web`, `e2e`, `docker-app`, `security`) and run `project-verify-archive`.

---

## iOS Safari PWA Web Push Checklist (Manual Verification in EVO-27a)

Test on a real iPhone running current iOS Safari against the tailnet HTTPS URL (with `VAPID_*` set in `.env`), plus desktop macOS Safari in **Light** and **Dark** themes:

1. **Before install (Safari tab):** Open Career OS in a normal iOS Safari tab → navigate to **Settings → Alerts**. Confirm no crash or auto-prompt occurs, and the UI displays the Home Screen installation instruction (*"Share → Add to Home Screen"*).
2. **Install PWA:** Tap **Share → Add to Home Screen** on iPhone, launch Career OS from the Home Screen icon (confirm `standalone` display mode, safe-area inset clearance, and `manifest.webmanifest` icon/title).
3. **Service worker & CSP:** Verify in Safari Web Inspector (or `/api/csp-report` logs) that `/sw.js` registers cleanly with **zero** CSP or Trusted Types violations (`worker-src 'self'`, `trusted-types career-os-sw`).
4. **Opt-in via user gesture:** Tap **Enable push alerts** in Settings → confirm iOS displays the native notification permission sheet → tap **Allow** → confirm `POST /api/alerts/push/subscribe` succeeds and the device appears under registered devices.
5. **Delivery & Lock Screen:** Tap **Send test push** → background or lock the iPhone → verify a visible notification banner appears on the Lock Screen/Notification Center (never silently dropped).
6. **Tap deep-link:** Tap the notification (for a reply, interview, or test push) → confirm it opens/focuses the installed Career OS PWA directly at the target route (`/jobs/<id>?tab=activity` or `/`).
7. **Persistence & Unsubscribe:** Force-quit and relaunch the PWA → verify subscription remains active in Settings; tap **Disable / Remove device** → confirm `DELETE /api/alerts/push/subscriptions/{id}` removes it and test pushes no longer arrive.
8. **Stale subscription pruning:** Revoke notification permission in iOS **Settings → Notifications → Career OS**, send a test push from desktop, and confirm `career-os-api` receives `410 Gone` / `404` and deletes the dead `push_subscriptions` row automatically.
9. **CalDAV `VALARM` & SMTP digest:** Create an interview reminder → confirm Apple Calendar on iPhone/Mac syncs it from Radicale with the `VALARM` alert attached; trigger `POST /api/alerts/digest/test` → confirm plain-text digest arrives in Apple Mail on Mac/iPhone addressed solely to `SMTP_TO`.

---

## Rollback Plan

- **Before deploying `0015` or `0016`:** Take a manual snapshot via `scripts/backup-db.sh` (or verify Litestream replica via `scripts/restore-drill.sh`).
- **EVO-27a runtime rollback:**
  - Clearing `IMAP_HOST` / `VAPID_PRIVATE_KEY` / `SMTP_DIGEST_ENABLED=false` in `.env` and restarting disables IMAP, Web Push, and SMTP digest immediately without touching the database.
  - Because `0015` preserves `email_drafts` and migrates `gmail_threads` rows to `mail_threads` (`provider = 'gmail_legacy'`), downgrading to the pre-27a image uses the pre-migration backup snapshot.
- **EVO-27b rollback:** Restores the pre-27b SQLite backup and `.env` (`GOOGLE_*`, `TOKEN_ENCRYPTION_KEY`) if Google OAuth ever needed to be temporarily re-enabled.

---

## Execution Notes / Deviations

- **Task A1 (`web-push-native` -> `sad-web-push`):** `web-push-native = "0.5"` failed `cargo audit` because its `p256 0.13` / `jwt-simple 0.12` transitive dependency pulls `crypto-bigint 0.5.5` (**RUSTSEC-2026-0387**: multiple timing variability issues, fixed in `>=0.7.6`). Per `AGENTS.md` Rule 7, replaced `web-push-native` with `sad-web-push = { version = "0.12", default-features = false }` (`Apache-2.0`, maintained fork of `web-push` using `p256 0.14` / `crypto-bigint 0.7.11`, `aes-gcm 0.11`, `hkdf 0.13`, `sha2 0.11`), plus `p256 = "0.14"` (`ecdh`, `ecdsa`, `getrandom`, `std`). With `default-features = false`, `sad-web-push` compiles zero HTTP/TLS/OpenSSL/curl dependencies and builds pure-Rust VAPID ES256 + `aes128gcm` `http::Request<Vec<u8>>` payloads dispatched via our `reqwest` `PublicOnly` SSRF-safe client; `cargo audit` reports **0 vulnerabilities**.
- **Task A1 (ADR-011 path):** Created `docs/adr/ADR-011-imap-drafts-and-owner-digest.md` as requested.
- **Task A3 (deferred):** Blocked on unbuilt EVO-18 work, not on EVO-27a. `discovery_suggestions` exists, but the posting guard and hits (EVO-18 PR 6) and the `DiscoveryRead` model task (PR 7) do not. EVO-18 PR 7 also needs the owner to run `--alert-mail-check` on real mail and confirm the alert sender addresses. A3 should land as part of EVO-18 PR 7 over `ImapClient::fetch_alert_messages`, which A2 already provides. 27b does not depend on it.
- **Task A4 (`P0D`):** The `icalendar` crate renders a zero trigger as `TRIGGER:P0D` (`;RELATED=END` for due `VTODO`s), not `PT0S`. Both are valid RFC 5545 durations. Negative leads render as `-PT3600S` / `-PT900S`. `default_alarms` now takes `&CaldavConfig`; `CALDAV_ALARM_*` settings were already added in EVO-26. An empty list disables that kind's alarms.
- **Task A5 (split):** A5a = Web Push client, `alerts` module, routes and CSP; A5b = SMTP digest and its daily trigger. `web-push-native` is replaced by `sad-web-push` (see A1 note): it builds the VAPID signature and the `aes128gcm` body, and `scanner::http::Http::post` (new, same guard as `get`) sends it. The CSP change is `APP_CSP` only; `DOCS_CSP` keeps `worker-src 'none'`.
- **Task A5a (dispatch):** One `alerts::dispatch_due` claims `('web_push', key)` with `INSERT OR IGNORE` before sending, so overlapping ticks and restarts cannot double-send. If no device receives a push, the claim is released so the next run retries. Pushes only cover items from the last 48 hours, up to 5 per kind per run, so enabling alerts never floods. It runs every 5 minutes, after each mail sync and after hourly scoring. A device is dropped on `404`/`410`, or after 5 failures in a row.
- **Task A5b (digest):** `digest.rs` claims `('smtp_digest', 'digest:YYYY-MM-DD')` before building, so it never runs twice in a UTC day. A failed send releases the claim and the scheduler retries at most 3 times a day, 10 minutes apart. An empty morning keeps the claim and sends nothing unless `SMTP_DIGEST_SEND_EMPTY=true`. Lines carry company, role and counts only (a test seeds mail subject and snippet text and asserts neither appears). `POST /api/alerts/digest/test` bypasses the clock and the dedup but still sends only to `SMTP_TO`.
- **Task A6 (web):** `modern-web-guidance` has no Web Push or service worker guide (its search returned unrelated topics), so the design follows the spec: user-gesture permission, a Trusted Types policy for `/sw.js`, and iOS Home Screen detection. The Mail and Alerts cards share one palette target, `settings-mail-alerts`. All `mail.google.com` links are gone, including for legacy `gmail_legacy` rows. The identifiers `gmailDraft`, `gmailThreads` and `gmailStatus` became `mailDraft`, `mailThreads` and `mailStatus`. The timeline source is `mail` (what the server emits). `web/src/api/core.ts` `request` now returns `undefined` for a 204. `e2e/specs/outside-writes.spec.ts` was rewritten for Apple Mail Drafts (the confirm-header tests no longer apply to drafts), and `alerts-mail.spec.ts` was added. The manual iOS checklist is **not** done; it needs a real iPhone, a VAPID key and a tailnet URL.
- **Deviation (acceptance 7, `Kind::Draft`):** `outside_writes::Kind::Draft` and `OUTSIDE_WRITE_LIMIT_DRAFTS` were left in place. Drafts no longer call `outside_writes`, but about 20 of that module's tests and the Settings "Writes to Google" card still use the kind, and EVO-27b deletes the whole module (B1/B2). Removing it in 27a would mean rewriting tests that 27b then deletes. Until 27b, the card still lists a "Gmail drafts" limit that nothing uses.
- **Deviation (docs):** `docs/trust.md`, `architecture.md`, `glossary.md` and `README.md` got the 27a additions (IMAP, Web Push, digest, `VALARM`) in the A6 PR. Removing the remaining Google text stays in B3.
- **Follow-up (high-fit alerts):** matches alert only for jobs created in the last 7 days and updated in the last 48 hours, at most 5 per kind per run, once per job ever (`highfit:<job_id>`). Keying alerts to the hourly batch's own scored set, as the spec words it, would need a scored-at timestamp on `jobs`.
- **EVO-27a real-device check (2026-12-03):** Owner completed live iOS Safari PWA Web Push checklist, digest test send, and Light/Dark review against live deploy `472c2db`. Phase 2 (`EVO-27b`) amended 2026-12-03 after auditing post-EVO-29/31 callers (`crypto.rs`/`secrets.rs`/`aes-gcm`/`RateLimitedCode`/Mail Draft E2E preservation, `0017` migration number, `GOOGLE_CALLBACK_PATH` removal, and `TOKEN_ENCRYPTION_KEY` fallback).
