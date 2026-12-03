# EVO-27: Apple Mail via IMAP, Apple-native Alerting, and Final Google Teardown

- **Status:** EVO-27a Shipped; **EVO-27b Amended (2026-12-03, awaiting owner approval after EVO-29 / EVO-31)**
- **Date:** 2026-12-01
- **Direction:** `project/evolution.md` (2026-12-01 Platform & Rules Reset), `docs/charter.md`, `docs/trust.md`
- **Depends on:**
  - Post-seams refactor PR (`sync_google_workspace` split into `sync/gmail.rs`, `sync/calendar.rs`, `sync/drive_docs.rs`; `/calendar-reminder` moved out of `comms.rs`; centralized `AppState::for_test`; single-directive-per-line `APP_CSP`; modularized `ConnectionsSection`; per-integration `config.rs`)
  - **EVO-26** (Radicale CalDAV container on OrbStack + CalDAV `VEVENT`/`VTODO` writer) — prerequisite for **EVO-27a**
  - **EVO-25** (built-in live Docs editor replacing Google Docs/Drive) + **EVO-26** + **EVO-27a** — prerequisites for **EVO-27b**
- **Reserved numbers:**
  - Migrations: `0015_imap_and_alerting.sql` (**EVO-27a**), `0017_drop_google_tables.sql` (**EVO-27b**, bumped from `0016` which `0016_onboarding.sql` took in EVO-29)
  - ADR: **ADR-011** (amends **ADR-003**: *IMAP Drafts & Owner-Only Digest, Never Auto-Send*)

---

## Problem & Context

Following **EVO-24** (single-user SQLite collapse, Linear & Maps removal), **EVO-25** (built-in live Docs replacing Google Drive/Docs), and **EVO-26** (Radicale CalDAV replacing Google Calendar), Gmail OAuth (`crates/api/src/integrations/gmail.rs`), Google OAuth token lifecycle (`google_auth.rs`, `oauth_tokens`, `TOKEN_ENCRYPTION_KEY`), and the Google write-guard machinery (`outside_writes.rs`, `middleware/confirm.rs`, `GOOGLE_WRITES_ENABLED`) remain the last pieces tying `career-os` to Google Workspace's 7-day Testing-mode re-auth loop.

At the same time, replacing Gmail with standard IMAP means notifications can no longer rely on Google Calendar push or Gmail mobile notifications alone—the owner needs reliable, Apple-native alerting across Mac and iPhone (Calendar/Reminders alarms, installed PWA push notifications on iOS/macOS Safari, and an optional morning digest email) without introducing SaaS dependencies or risking autonomous outreach.

Because **EVO-27a** only requires **EVO-26** (to build `VALARM` triggers onto the CalDAV writer) while Google OAuth/Drive may still be temporarily active until **EVO-25** merges, EVO-27 is split into two sequential phases:

1. **EVO-27a (runs after EVO-26 merges):** Replaces the Gmail consumer with direct IMAP (recruiter reply sync, job-alert email reading, and `Drafts` append; never auto-sends), adds tiered Apple-native alerting (CalDAV `VALARM` + built-in VAPID Web Push + optional SMTP morning digest), stores new secrets in `.env` only, and removes `gmail.rs` / `sync/gmail.rs` / `AppState.gmail` / `Kind::Draft`.
2. **EVO-27b (runs ONLY after EVO-25, EVO-26, and EVO-27a are all merged — amended 2026-12-03 for EVO-29 / EVO-31):** Performs the final Google teardown—removing Google OAuth (`google_auth.rs`, `oauth_tokens`, `/api/auth/google/*`), `GOOGLE_CALLBACK_PATH` auth exemption, `outside_writes.rs`, `confirm.rs` (`X-CareerOS-Confirm`), `GOOGLE_WRITES_ENABLED`, hourly/daily caps, `AppState.cipher`, and all remaining `GOOGLE_*` config/UI/E2E artifacts—while preserving `X-CareerOS-Client` CSRF protection, `crates/api/src/crypto.rs` (`TokenCipher` + `aes-gcm`), `crates/api/src/secrets.rs` (`SecretStore`), and read fallback support for `TOKEN_ENCRYPTION_KEY` / `CAREER_OS_TOKEN_KEY` (which currently seal live `integration_config` secrets).

---

## Goals

### EVO-27a
- **Direct IMAP for Apple Mail:** Connect over implicit TLS (`993`) with an app password in `.env` to:
  1. Sync `INBOX` (and `Sent` headers) for recruiter replies, parse headers/snippets with `mail-parser`, detect `needs_reply`, link deterministically via `sync/link.rs` (zero AI on personal mail), and surface replies in Today, Pipeline, Activity, and Timeline.
  2. Read job-alert emails (LinkedIn, Indeed, Wellfound) for **EVO-18** discovery under strict size, attachment, sender-allowlist, `Authentication-Results`, and PII-redaction rules.
  3. Append user-reviewed follow-up/reply drafts to the IMAP `\Drafts` mailbox (`\Draft \Seen` flags) so they appear immediately in Apple Mail on Mac and iPhone—**never auto-sending**.
- **Tiered Apple-native alerting:**
  1. **Tier 1 (Local device alarms via CalDAV `VALARM`):** Attach RFC 5545 `VALARM` triggers (`ACTION:DISPLAY`) to `VEVENT` and `VTODO` items produced by EVO-26's CalDAV writer so Apple Calendar and Apple Reminders fire native offline alerts on macOS and iOS.
  2. **Tier 2 (Built-in PWA Web Push):** Implement pure-Rust VAPID + RFC 8291/8188 Web Push in `career-os-api`, relax `APP_CSP` `worker-src` to `'self'` with an explicit `TrustedScriptURL` policy (`career-os-sw`) for `/sw.js`, and support iOS/macOS Safari installed-PWA notifications for replies, upcoming interviews, due follow-ups, and high-score matches.
  3. **Tier 3 (Optional SMTP morning digest):** Send one plain-text morning summary email via TLS SMTP strictly to the owner's configured `SMTP_TO` address in `.env`, deduplicated per UTC day.
- **`.env`-only secrets:** Keep `IMAP_PASSWORD`, `SMTP_PASSWORD`, and `VAPID_PRIVATE_KEY` strictly in `.env` (never stored or encrypted in SQLite).
- **Clean Gmail consumer removal:** Delete `gmail.rs`, `sync/gmail.rs`, `AppState.gmail`, and `outside_writes::Kind::Draft` usage while keeping `google_auth.rs` / `drive.rs` / `outside_writes.rs` intact for EVO-25 if EVO-25 is not yet merged.

### EVO-27b
- **Zero Google footprint:** Remove every remaining Google OAuth, Drive, write-guard, `outside_writes`, `confirm.rs`, `TOKEN_ENCRYPTION_KEY`, and `crypto.rs` (`aes-gcm`) code path, route, config field, env var, Compose entry, UI card/pill, and obsolete E2E spec.
- **Database cleanup:** Drop dead Google/guard tables (`oauth_tokens`, `outside_writes`, and any pre-existing leftover Google columns/tables) via `0016_drop_google_tables.sql` without rebuilding parent `jobs` or `applications` tables.
- **Preserve core security invariants:** Keep `middleware/csrf.rs` (`X-CareerOS-Client`, `Sec-Fetch-Site`, `Origin`), Tailscale identity auth (`AUTH_USER_HEADER` / `ALLOWED_AUTH_USER`), strict CSP/Trusted Types, untrusted text rendering (`UntrustedMarkdown`), and "never auto-send email" (**ADR-011**).

---

## Non-Goals

- Sending recruiter emails or job applications directly from Career OS via SMTP (human always sends from Apple Mail).
- Storing IMAP/SMTP passwords or VAPID private keys in SQLite or exposing any secret over `/api/settings` or OpenAPI responses.
- Running a self-hosted mail server (Postfix/Dovecot) on the Mac mini—Career OS connects as an IMAP/SMTP client to the owner's existing mailbox provider (e.g., iCloud Mail, Fastmail, or equivalent).
- Background silent Web Push data sync (forbidden on iOS Safari; every push must call `showNotification`).
- Offline full-app asset caching in `sw.js` (avoid stale SPA cache bugs; `sw.js` handles push + notification click only).
- Re-introducing WebAuthn passkeys (`EVO-5`, dropped 2026-12-01) or multi-user notification routing.

---

## Crate & Dependency Choices (`AGENTS.md` Rule 7)

All new Rust dependencies use pure-Rust TLS/crypto (`rustls` `0.23` + `ring` `0.17.14` + `webpki-roots` `1.0` already in `Cargo.lock`), avoiding OpenSSL/libcurl system libraries in `gcr.io/distroless/cc-debian13:nonroot` (`linux/arm64`) and eliminating **RUSTSEC-2025-0015**.

| Concern | Selected Crate (Pinned Minor) | Licence | Why This Choice | Rejected Alternatives & Why |
|---|---|---|---|---|
| **IMAP client** | `async-imap = { version = "0.12", default-features = false, features = ["runtime-tokio"] }` | `MIT OR Apache-2.0` | Async Tokio client, stream-agnostic (`tokio-rustls` in prod, loopback `TcpStream` in unit tests), clean `LIST` / `SELECT` / `UID SEARCH` / `UID FETCH` / `APPEND` support. | `imap` (sync-only, needs `spawn_blocking` + `native-tls` default); `imap-next` (lower-level sans-I/O state machine requiring custom command framing). |
| **MIME & header parsing** | `mail-parser = "1.0"` | `Apache-2.0 OR MIT` | Already evaluated and approved in `EVO-18`; zero-copy RFC 5322, RFC 2047, multipart MIME, and 41+ charset decoder. | Hand-rolled header/MIME parser (error-prone on charsets, folded headers, and multipart boundaries). |
| **SMTP digest & RFC 5322 draft builder** | `lettre = { version = "0.11", default-features = false, features = ["smtp-transport", "builder", "hostname", "tokio1", "tokio1-rustls", "ring", "webpki-roots"] }` | `MIT` | Reuses `rustls` `0.23` + `ring` + `webpki-roots` already in `Cargo.lock`; single `lettre::Message` builder produces RFC 5322 bytes for both IMAP `APPEND` (`Drafts`) and `AsyncSmtpTransport` digest delivery, with `AsyncStubTransport` for tests. | Hand-rolled SMTP client (complex STARTTLS/auth state machine); `native-tls` feature (pulls OpenSSL into distroless). |
| **Web Push (VAPID + ECE)** | `web-push-native = "0.5"` (+ existing `reqwest` `0.12` `rustls-tls`) | `MIT OR Apache-2.0` | Pure Rust (`p256`, `jwt-simple`, `ece-native`), builds an `http::Request<Vec<u8>>` executed via our guarded `reqwest` client—zero OpenSSL, zero `isahc`/`curl-sys`, avoids `RUSTSEC-2025-0015` (CVE-2025-53604). | `web-push` `0.11` (requires OpenSSL/`isahc` and had RUSTSEC-2025-0015 eager `Content-Length` allocation). |

> **Supply-chain gate:** Implementation PRs run `cargo audit` and inspect `Cargo.lock` additions; **EVO-27b** additionally removes `aes-gcm` once `crates/api/src/crypto.rs` is deleted.

---

## Detailed Design — EVO-27a (IMAP + Apple-Native Alerting)

### 1. Direct IMAP Integration (`crates/api/src/integrations/imap.rs`)

- **Configuration (`crates/api/src/config.rs`, `.env.example`, `docker-compose.yml`):**
  Grouped under `ImapConfig` (redacted `Debug` impl—`password` never prints in logs or debug output):
  - `IMAP_HOST` (empty disables IMAP sync & draft append)
  - `IMAP_PORT` (default `993`, implicit TLS via `tokio-rustls` + `webpki-roots`; `IMAP_TLS` implicitly required—never plaintext in production; loopback/test-only plain-stream constructor under `#[cfg(test)]`)
  - `IMAP_USER`
  - `IMAP_PASSWORD` (app-specific password in `.env` only)
  - `IMAP_INBOX_MAILBOX` (default `INBOX`)
  - `IMAP_SENT_MAILBOX` (optional override; otherwise discovered via IMAP `LIST` `\Sent` special-use attribute, falling back to `Sent` / `Sent Messages`)
  - `IMAP_DRAFTS_MAILBOX` (optional override; otherwise discovered via IMAP `LIST` `\Drafts` special-use attribute, falling back to `Drafts`)
  - `MAIL_SYNC_INTERVAL_HOURS` (1–168, default `12`; falls back to `GOOGLE_SYNC_INTERVAL_HOURS` during 27a transition if unset)
  - `IMAP_AUTH_SERV_ID` (optional expected `Authentication-Results` authserv-id for job-alert verification)
  - `startup` validation: partial IMAP config (e.g., `IMAP_HOST` set without `IMAP_USER` or `IMAP_PASSWORD`, or placeholder `IMAP_USER` on non-test startup) logs a clear config error or fails closed on invalid port/host.
- **No-Send Structural Guarantee (`ADR-011`):**
  - `ImapClient` connects only to the IMAP server (`IMAP_HOST:IMAP_PORT`). It cannot send email.
  - `DraftMessage` builds RFC 5322 plain-text messages via `lettre::Message::builder()` with CR/LF stripped on header fields, optional `In-Reply-To` / `References` headers when replying to a linked `mail_threads` row, UTF-8 plain text body, and `APPEND`s to the `\Drafts` mailbox with `\Draft \Seen` flags.
  - Updating an existing confirmed draft (`email_drafts.imap_uid` set): `APPEND`s the updated message first (so a network/IMAP error never destroys the prior draft), records the new `imap_uid` + `imap_message_id`, then best-effort marks the previous `imap_uid` `\Deleted` + `UID EXPUNGE` (ignoring missing UID if the user already edited/sent/deleted it in Apple Mail).
- **Recruiter Reply Sync (`crates/api/src/sync/imap.rs`, replacing `sync/gmail.rs`):**
  - Fetches recent `INBOX` messages (e.g., last 60 days or bounded latest N=100 UIDs, `BODY.PEEK[HEADER.FIELDS (...)]` + bounded plain-text preview `<= 4 KiB` so reading never marks unread messages `\Seen` in Apple Mail!).
  - Fetches recent `Sent` headers (`Message-ID`, `In-Reply-To`, `References`, `Date`) to detect whether the owner already replied to a thread.
  - Parses headers/snippets via `mail-parser`. Thread grouping key (`thread_id` in `mail_threads`): normalized root `Message-ID` from `References[0]` -> `In-Reply-To` -> `Message-ID` -> fallback normalized subject hash.
  - `needs_reply` rule: `true` iff latest message in thread is in `INBOX`, sender is not `IMAP_USER`, no `Auto-Submitted` (other than `no`), no `Precedence: bulk|list|junk`, and sender local-part is not automated (`noreply`, `donotreply`, `notification`, `notifications`, `mailerdaemon`, `postmaster`).
  - Upserts into `mail_threads` (`provider = 'imap'`) and runs `sync::link::relink_all(&state.pool)` (deterministic company/domain matching only; **zero AI** on personal inbox threads).
  - Manual sync route: `POST /api/sync/mail` (`409 MAIL_NOT_CONFIGURED` if IMAP unconfigured, `409 SYNC_IN_PROGRESS` via `mail_sync_lock`), recording `run_type = 'mail_sync'` in `sync_runs`. During the 27a transition (until **EVO-27b** deletes `GoogleSyncPanel.tsx` and `POST /api/sync/google`), `sync_google_workspace` retains `sync::drive_docs` if EVO-25 is not yet merged, or returns zero counts if EVO-25 has already merged.
- **Job-Alert Email Reader over IMAP (`crates/api/src/discovery/sources/alert_mail.rs` + `--alert-mail-check`):**
  - Preserves **EVO-18** Threat T9/T13/T14 boundaries over IMAP:
    1. Searches `INBOX` since the stored `discovery_source_state` UID/date cursor (`source = 'job_alert_email'`) only for allowlisted alert senders (LinkedIn, Indeed, Wellfound exact sender constants in code).
    2. Checks `RFC822.SIZE <= 1 MiB` and inspects `BODYSTRUCTURE` / MIME parts to skip any message carrying attachments before reading body bytes.
    3. Verifies single `From` address on allowlist and inspects only the **topmost** `Authentication-Results` header (optionally pinned to `IMAP_AUTH_SERV_ID`) requiring `dmarc=pass` aligned with the `From` domain (or `dkim=pass` for that domain when DMARC result is absent; `dmarc=fail` or absent header skips and counts).
    4. Reduces body with `mail-parser` + `scanner/html.rs` (`html5gum`): strips `IMAP_USER`, recipient headers, display names, `discovery.redact` entries, footers, and tracking URL params (keeping trimmed allowlisted-host job links only).
    5. Produces untrusted `discovery_suggestions` (`source = 'job_alert_email'`, `source_type = 'discovery'` or `'gmail_alert'` legacy-compatible, `discovered_via = 'job_alert_email'`). Never modifies `applications`, `mail_threads`, or `calendar_events`.
    6. Host diagnostic `--alert-mail-check` prints aggregate counts, `From` addresses (`>= 3` hits only), `Authentication-Results` pass/fail counts, link hostnames, and query param names—zero subjects, bodies, or personal addresses.

### 2. Mail Routes & Schema Evolution (`0015_imap_and_alerting.sql`)

- **Important SQLite invariant (`db.rs` enables `PRAGMA foreign_keys = ON`):** Never `DROP TABLE jobs` or `DROP TABLE applications` in migrations, as SQLite cascades deletes inside SQLx transactions. Only leaf tables are rebuilt; parent tables remain untouched.
- **Migration `0015_imap_and_alerting.sql`:**
  1. Rename leaf table `gmail_threads` -> `mail_threads`, update indexes (`idx_mail_threads_needs_reply`, `idx_mail_threads_application_id`, `uq_mail_threads_thread_id`), and `ALTER TABLE mail_threads ADD COLUMN` for `message_id TEXT`, `imap_uid INTEGER`, `mailbox TEXT`, `in_reply_to TEXT`, `references_header TEXT`, `provider TEXT NOT NULL DEFAULT 'imap'` (existing rows tagged `'gmail_legacy'`).
  2. Extend leaf table `email_drafts`: `ALTER TABLE email_drafts ADD COLUMN imap_uid INTEGER;`, `ALTER TABLE email_drafts ADD COLUMN imap_message_id TEXT;`, `ALTER TABLE email_drafts ADD COLUMN in_reply_to TEXT;` (keeps nullable `gmail_draft_id` until 27b).
  3. Rebuild leaf table `sync_runs` (using `0006`/`0011` pattern) so `run_type CHECK` includes `'mail_sync'` and `'digest_send'` alongside `'ats_scan', 'social_scan', 'gmail_sync', 'tier1_score', 'manual_ingest'`.
  4. Create `push_subscriptions` (`id`, `endpoint` UNIQUE, `p256dh`, `auth`, `device_label`, `created_at`, `last_used_at`, `failure_count INTEGER NOT NULL DEFAULT 0`).
  5. Create `alert_deliveries` (`id`, `channel TEXT CHECK (channel IN ('web_push', 'smtp_digest'))`, `event_key TEXT`, `sent_at TEXT`, `UNIQUE (channel, event_key)`).
- **API routes & shapes updated in 27a:**
  - `POST /api/jobs/{id}/email-draft`: saves locally first; when `confirmed: true` (JSON body checkbox review), appends to IMAP `Drafts` via `state.imap` (no `Confirm` header / `outside_writes` reservation / `GOOGLE_WRITES_ENABLED`). Returns `409 MAIL_NOT_CONFIGURED` if IMAP is unset (draft text still saved locally!).
  - `GET /api/mail-threads/unlinked` and `PUT /api/mail-threads/{id}/application` (replacing `/api/gmail-threads/...`).
  - `POST /api/sync/mail` (syncs IMAP now); `GET /api/mail/status` (reports `{ configured, host, inbox_mailbox, drafts_mailbox, last_sync }`—never passwords!).
  - `GET /api/today`, `GET /api/tracker`, `GET /api/jobs/{id}`, `GET /api/jobs/{id}/activity`: read from `mail_threads`, exposing `mail_threads` / `mail_status` / `mail_draft` (with `TimelineItem.source = 'mail'`). `triage.rs` undo check references `mail_threads`.
  - **Outside links rule (`docs/trust.md` §3):** Do not emit `https://mail.google.com/...` URLs or non-http `message://` links; surface subject, sender, timestamp, and snippet as plain text (`Open in Apple Mail` is local on the user's device, with an optional copy-subject helper).

### 3. Tiered Apple-Native Alerting (EVO-27a)

#### Tier 1 — CalDAV `VALARM` Triggers (builds on EVO-26)
- Implement EVO-26's reserved `default_alarms` hook in `crates/api/src/integrations/caldav/ics.rs` (populating `EventSpec.alarms: Vec<AlarmSpec>` and `TodoSpec.alarms: Vec<AlarmSpec>`, where `AlarmSpec { trigger_offset_minutes: i64, description: String }`) and wire it across `crates/api/src/routes/calendar.rs`, `routes/tracker.rs`, and `sync/caldav.rs`:
  - `interview` `VEVENT`: `[-60, -15]` minutes (`TRIGGER:-PT60M` and `TRIGGER:-PT15M`, `ACTION:DISPLAY`, `DESCRIPTION:<summary>`).
  - `prep` `VEVENT`: `[-15]` minutes (`TRIGGER:-PT15M`).
  - `followup` `VEVENT` / `VTODO` (with `DUE`): `[0]` minutes (`TRIGGER:PT0S`, anchored to `START` on `VEVENT` or `DUE` on `VTODO`).
- Configurable via optional `CALDAV_ALARM_INTERVIEW_MINUTES` (default `60,15`) / `CALDAV_ALARM_PREP_MINUTES` (default `15`) on `CaldavConfig`.
- Apple Calendar and Apple Reminders on Mac/iPhone natively schedule local alerts from these `VALARM` triggers without requiring push connectivity at trigger time.

#### Tier 2 — Built-in PWA Web Push (VAPID + iOS/macOS Safari)
- **Env config (`.env` only):**
  - `VAPID_PUBLIC_KEY` (65-byte SEC1 uncompressed base64url)
  - `VAPID_PRIVATE_KEY` (32-byte raw P-256 scalar base64url; redacted in `Debug`)
  - `VAPID_SUBJECT` (`mailto:...` or `https://...`; defaults to `mailto:${ALLOWED_AUTH_USER}` when valid email)
  - Startup helper flag `--generate-vapid-keys` on `career-os-api` prints a freshly generated `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` pair for `.env`.
- **SSRF & Payload Hardening (`crates/api/src/integrations/web_push.rs`):**
  - Validates subscription `endpoint` using `https://` on default port 443, no credentials, no redirects (`reqwest::redirect::Policy::none()`), and our existing `scanner::http::is_public` / `PublicOnly` DNS resolver (loopback/test mock bypass confined strictly to `#[cfg(test)]`).
  - Caps push service response body read at `64 KiB`.
  - Signs VAPID `ES256` JWT + encrypts payload (`aes128gcm`) using `web-push-native`.
  - On `404` / `410` from push endpoint: deletes the stale row from `push_subscriptions`. On `429` / `5xx`: increments `failure_count`, pruning after 5 consecutive failures.
- **Dispatch triggers & Deduplication (`scheduler.rs` + `alert_deliveries`):**
  - User preferences stored in `settings` under key `alert_preferences` (toggles for `replies`, `interviews`, `followups`, `high_fit`, `high_fit_min_score` default `80`, `quiet_hours_utc` optional):
    1. **Recruiter reply needing response:** immediately after IMAP sync when a linked `mail_threads` row has `needs_reply = 1` (key `reply:<thread_id>:<last_message_at>`).
    2. **Upcoming interview:** within 60 minutes ahead in `calendar_events` (`kind = 'interview'`, key `interview:<event_id>:1h`).
    3. **Follow-up due today:** once per due follow-up instant (key `followup:<job_id>:<due_date>`).
    4. **High-fit match scored:** after hourly scoring batch when score `>= high_fit_min_score` and job is `pending_triage` (key `highfit:<job_id>`).
  - **Privacy in push payloads:** Notification titles/bodies carry company + role + action prompt only (never full JD prose, raw email body, or candidate PII), truncated cleanly for iOS lock screen readability.
- **API routes (`crates/api/src/routes/alerts.rs`):**
  - `GET /api/alerts/status`: returns `{ vapid_configured, vapid_public_key, subscription_count, subscriptions: [{ id, device_label, created_at, last_used_at }], smtp_configured, smtp_digest_enabled, preferences }` (never returns `VAPID_PRIVATE_KEY` or `SMTP_PASSWORD`).
  - `PUT /api/alerts/preferences`: validates and saves `alert_preferences` in `settings`.
  - `POST /api/alerts/push/subscribe`: validates `endpoint` (HTTPS + public host), `p256dh`, `auth`, upserts into `push_subscriptions` (`X-CareerOS-Client` required).
  - `DELETE /api/alerts/push/subscriptions/{id}`: unsubscribes/deletes a device registration.
  - `POST /api/alerts/push/test`: sends one visible test notification to registered subscriptions (returns per-subscription ok/pruned/error counts).
  - `POST /api/alerts/digest/test`: sends one digest email strictly to `SMTP_TO` when SMTP is configured.
- **Service Worker, CSP & Web UI (`web/public/sw.js`, `crates/api/src/middleware/security_headers.rs`, `web/src/features/settings/`):**
  - `APP_CSP` (post-seams line-per-directive):
    - Update `worker-src 'none';` -> `worker-src 'self';`.
    - Preserve EVO-25's Trusted Types posture: when `require-trusted-types-for 'script';` and `trusted-types ...;` are present, extend the allowlist with `career-os-sw` (`trusted-types career-os-sw;` pre-EVO-25 or `trusted-types editor-paste career-os-sw;` post-EVO-25; never `'unsafe-inline'` or `'unsafe-eval'`). If EVO-25 already exercised its Safari/Chromium Lexical fallback dropping `require-trusted-types-for 'script'` and `trusted-types`, keep that fallback rather than re-enabling it over the live docs editor (`script-src 'self' 'report-sample'` and `no-html-sinks.test.ts` remain enforced).
  - `web/public/sw.js` (minimal push-only worker, no fetch caching):
    - `self.addEventListener('push', ...)` **always** calls `event.waitUntil(self.registration.showNotification(title, { body, icon: '/icon-192.png', badge: '/icon-192.png', data: { url } }))` (mandatory for iOS Safari so subscriptions are not revoked).
    - `self.addEventListener('notificationclick', ...)` validates `data.url` starts with `/` (same-origin path only), closes notification, and focuses an existing client window or calls `clients.openWindow(url)`.
  - Frontend registration helper (`web/src/lib/push.ts`):
    - Feature-detects `'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window`.
    - Creates `window.trustedTypes?.createPolicy('career-os-sw', { createScriptURL: (u) => { if (u === '/sw.js') return u; throw new Error('blocked'); } })` when Trusted Types is available, falling back to `'/sw.js'` cleanly.
    - Detects iOS standalone mode (`matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true`) and only requests `Notification.requestPermission()` + `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })` synchronously from a user button click in Settings (`AlertsCard`).
  - **Settings & Activity UI (`MailCard`, `MailSyncPanel`, `AlertsCard`, `EmailDraftCard`, `ThreadsCard`):**
    - Built with `web/src/components/ui/` primitives (`InsetGroup`, `Button`, `Badge`, `Notice`, `bg-raised` wells) obeying the **EVO-22 UI Design Contract**: semantic tokens only (no hex/palette classes), 4/8px grid, zero nested bordered cards, sentence-case labels, coarse-pointer 44px touch floors (`min-h-control` / `min-h-control-sm`), keeping `uiContract.test.ts`, `tokenContrast.test.ts`, `uiCopy.test.ts`, and `no-html-sinks.test.ts` green.

#### Tier 3 — Optional SMTP Morning Digest (`crates/api/src/integrations/smtp.rs`)
- **Config (`.env` only, `SmtpConfig` with redacted `Debug`):**
  - `SMTP_DIGEST_ENABLED` (default `false`)
  - `SMTP_HOST`, `SMTP_PORT` (default `587`), `SMTP_TLS_MODE` (`starttls` | `smtps`, default `starttls`)
  - `SMTP_USER`, `SMTP_PASSWORD`
  - `SMTP_FROM`, `SMTP_TO` (validated single email address at config load/startup; if `SMTP_DIGEST_ENABLED=true` and `SMTP_HOST`/`SMTP_FROM`/`SMTP_TO` are missing or invalid, fail closed on startup!)
  - `SMTP_DIGEST_UTC` (default `13:00` `HH:MM`, parsed with existing `parse_clock`)
- **Owner-Only Send Guard (`ADR-011`):**
  - `SmtpDigestClient` exposes **only** `send_digest(&self, digest: &MorningDigest)` which builds a plain-text message (`Content-Type: text/plain; charset=UTF-8`) addressed exclusively to `self.to` (`SMTP_TO`). There is **no** generic `send(to, ...)` method anywhere in the crate—enforced by module API and compile/unit tests.
- **Scheduler task:** Checks once per minute (matching `discovery/runner.rs` clock-safe UTC trigger pattern) when `SMTP_DIGEST_ENABLED=true`, skips if `alert_deliveries` already has `('smtp_digest', 'digest:YYYY-MM-DD')` or if all digest counts are zero (unless `SMTP_DIGEST_SEND_EMPTY=true`, default `false` so empty mornings stay quiet), sends digest, records `alert_deliveries` + `sync_runs` (`run_type = 'digest_send'`).

---

## Detailed Design — EVO-27b (Final Google Teardown)

**Hard Gate:** EVO-27b starts **only after** EVO-25, EVO-26, and EVO-27a are all merged to `main`.

### 1. Audit of `TOKEN_ENCRYPTION_KEY` / `TokenCipher` Callers *(Amended 2026-12-03)*
Pre-EVO-29, Google OAuth was the only caller of `TokenCipher`. After EVO-29 (`0016_onboarding.sql` and `crates/api/src/secrets.rs`), `TokenCipher` (`crypto.rs`, `aes-gcm = "0.11"`) seals all in-app connection secrets (`mail`, `smtp`, `caldav`, `push`) in `integration_config.secrets_ciphertext`. Furthermore, on the live host `caldav`, `mail`, and `smtp` are currently sealed using `TOKEN_ENCRYPTION_KEY` from `.env` (no `SECRETS_KEY` or `${DATA_DIR}/secrets.key` exists).
- **Keep:** `crates/api/src/crypto.rs` (`TokenCipher`), `crates/api/src/secrets.rs` (`SecretStore`), `aes-gcm`, `RateLimitedCode` in `error.rs` (used by `UNLOCK_RATE_LIMITED`), and `SecretStore`'s `TOKEN_ENCRYPTION_KEY` / `CAREER_OS_TOKEN_KEY` read fallback (`config.token_encryption_key`) so existing sealed in-app secrets continue decrypting without disruption.
- **Delete:** Google's `AppState.cipher`, standalone `TokenCipher::from_encoded_key` Google init in `main.rs`, `google_auth.rs`, and Google references in `.env.example` / docs comments (document `SECRETS_KEY` as the primary key name while keeping `TOKEN_ENCRYPTION_KEY` accepted as fallback).

### 2. Backend Teardown
- **Delete files:**
  - `crates/api/src/integrations/google_auth.rs`
  - `crates/api/src/outside_writes.rs`
  - `crates/api/src/middleware/confirm.rs`
  - *(Verified EVO-25/EVO-26 already deleted `integrations/{drive,calendar}.rs`, `profile/drive_docs.rs`, and `sync/{drive_docs,calendar}.rs`.)*
- **Delete / update routes & modules:**
  - `crates/api/src/integrations/mod.rs`, `middleware/mod.rs`, `routes/mod.rs`: remove `google_auth`, `confirm`, `outside_writes`.
  - `crates/api/src/middleware/auth.rs`: remove `GOOGLE_CALLBACK_PATH` (`/api/auth/google/callback`) and the `exempt_local_callback` auth bypass.
  - `crates/api/src/routes/auth.rs`: delete `/api/auth/google/{status,url,account,callback,disconnect}` and their handlers/schemas; keep `GET /api/me` returning `{ login, display_name, role, status }` (no `google_connected`).
  - `crates/api/src/routes/workspace.rs`, `state.rs` & `scheduler.rs`: remove `POST /api/sync/google`, `sync_google_workspace` / `sync_google_now` / `run_google_sync`, `AppState.sync_lock`, `AppState.google_userinfo_url`, and any `google_connected` references.
  - `crates/api/src/state.rs` & `main.rs`: remove `AppState.cipher`, standalone Google `TokenCipher` init in `main.rs`, `google_access_token`, and `GoogleOAuthClient` wiring (keep `AppState.secrets` and `SecretStore::from_env`).
  - `crates/api/src/routes/jobs.rs`: drop `gmail_draft_id` from `EmailDraftRecord` and its `SELECT` query (leave historical `applications.gmail_thread_id` untouched so parent `applications` never rebuilds, or keep legacy read-only compatibility).
  - `crates/api/src/config.rs`, `docker-compose.yml`, `.env.example`, `e2e/run-local.sh`: remove `GoogleConfig`, `GOOGLE_*` (including `IMAP_SYNC_INTERVAL_HOURS`'s `.or_else(|| get("GOOGLE_SYNC_INTERVAL_HOURS"))` fallback and `self.google.validate()?`), `OutsideWriteLimits`, `OUTSIDE_WRITE_*`, `EXEMPT_LOCAL_GOOGLE_CALLBACK`, and `GOOGLE_WRITES_ENABLED`; rename key comments to `SECRETS_KEY` while preserving `TOKEN_ENCRYPTION_KEY` passthrough/fallback for existing sealed DB rows.
  - `crates/api/src/openapi.rs` & `error.rs`: update `auth` tag description and remove unused `PreconditionRequiredCode` (`RateLimitedCode` stays for `UNLOCK_RATE_LIMITED`, doc comment updated).
  - **Keep untouched:** `crates/api/src/middleware/csrf.rs` (`X-CareerOS-Client` header + `Sec-Fetch-Site` / `Origin` enforcement), `crypto.rs`, `secrets.rs`, and `aes-gcm`.
- **Migration `0017_drop_google_tables.sql`:**
  - `DROP TABLE IF EXISTS oauth_tokens;`
  - `DROP TABLE IF EXISTS outside_writes;`
  - Rebuild leaf table `email_drafts` without `gmail_draft_id` (preserving `id, application_id, to_email, subject, body, confirmed, updated_at, imap_uid, imap_message_id, in_reply_to`, `ON DELETE CASCADE` FK to `applications`, and `uq_email_drafts_application_id`).
  - Delete obsolete rows in `sync_cursors` (`google_oauth_state`) and `settings` (`google_drive_output_folder_id`, `google_drive_projects_folder_id`, `drive_output_folder_name`). Keep historical `sync_runs` (`'gmail_sync'`) and `mail_threads` (`provider = 'gmail_legacy'`) intact.

### 3. Frontend & E2E Teardown
- **Delete files:**
  - `web/src/components/GoogleAuthPill.tsx`
  - `web/src/components/GoogleSyncPanel.tsx`
  - `web/src/features/settings/connections/GoogleCard.tsx`
  - `web/src/features/settings/connections/GoogleCallbackNotice.tsx`
  - `web/src/features/settings/connections/OutsideWritesCard.tsx`
  - `web/src/features/settings/connections/outsideWrites.ts`
  - `web/src/features/settings/connections/google.ts`
  - `web/src/features/settings/connections/api.ts`
  - `web/src/__tests__/confirmedWrite.test.ts` (replace with `web/src/__tests__/apiCore.test.ts` covering `X-CareerOS-Client`)
  - `web/src/__tests__/commuteAndAuth.test.tsx` (verified: tests only `GoogleAuthPill`)
- **Update files:**
  - `web/src/components/AppShell.tsx`, `AlertBanner.tsx`, `StatusFooter.tsx`: remove `googleStatusQuery`, `googleAuthMutation`, Google banner/footer rows; keep Local AI + Mail/Alert status cleanly.
  - `web/src/features/settings/SettingsView.tsx` & `connections/ConnectionsSection.tsx`: remove `GoogleCallbackNotice`, `GoogleCard`, `OutsideWritesCard`; retain `CaldavCard`, `MailCard`, and `AlertsCard`.
  - `web/src/api/core.ts`: remove `confirmedWrite` and `newIdempotencyKey` (keep `'X-CareerOS-Client': 'web'`).
  - `web/src/api/client.ts`, `queries.ts`, `types.ts`, `demoData.ts`, `web/src/features/job/activity/api.ts`: remove `confirmedWrite` usage in `saveEmailDraft`, `describeGoogleError`, `getGoogleAuthStatus`, `startGoogleAuth`, `syncGoogleNow`, `GoogleAuth*Response`, and Google auth fixtures (keep Google Maps transit links untouched unless removed separately).
  - `web/src/components/CommandPalette.tsx` & `paletteTargets.ts`: remove `settings-google` target, `"Sync Google"` command, and stale `"google"` keyword.
  - `web/src/__tests__/primitivesAndShell.test.tsx`, `profilePanel.test.tsx`, `workspace.test.tsx`: remove `/api/auth/google/*`, `GoogleSyncPanel`, and `googleStatus` props.
  - `e2e/specs/outside-writes.spec.ts` -> **preserve Apple Mail Draft E2E coverage:** move/rename the two Mail Draft tests (`unconfirmed email draft...` and `confirming a draft without IMAP...`) into `e2e/specs/alerts-mail.spec.ts` (or `e2e/specs/mail-drafts.spec.ts`) without `outside-writes` assertions before deleting `outside-writes.spec.ts`.
  - `e2e/specs/unit-10-files-mobile.spec.ts`: remove `/api/auth/google/*` mocks and the Google card test, and repoint the density test away from `google-card` to an active Settings card (`settings-caldav-card`). Update `mockGoogle` naming in `e2e/specs/unit-9-today.spec.ts` and `unit3-google-` slug in `e2e/specs/unit-3-activity.spec.ts`. Regenerate `web/src/__tests__/fixtures/*.json` via `UPDATE_FIXTURES=1`.

---

## Acceptance Criteria

### EVO-27a
1. **IMAP Sync & Linking:** Against a loopback mock IMAP server, `sync/imap.rs` fetches `INBOX` + `Sent`, parses headers/snippets via `mail-parser` without marking messages `\Seen`, accurately sets `needs_reply` (excluding self, `Auto-Submitted`, `Precedence: bulk|list|junk`, and automated local-parts, and clearing when a `Sent` reply references `Message-ID`), links deterministically to `applications` via `sync/link.rs`, and preserves manual links (`PUT /api/mail-threads/{id}/application`). Personal mail never reaches any AI model.
2. **IMAP Drafts (Never Auto-Send, ADR-011):** `POST /api/jobs/{id}/email-draft` saves locally first even when IMAP fails or is unconfigured (`409 MAIL_NOT_CONFIGURED`). When `confirmed: true`, `ImapClient` builds an RFC 5322 plain-text message (stripping CR/LF header injection, encoding UTF-8 subjects, attaching `In-Reply-To`/`References` when present) and appends it to `\Drafts` with `\Draft \Seen` flags. Tests assert `ImapClient` exposes no send method and never issues SMTP calls.
3. **IMAP Job-Alert Mail (EVO-18 boundary):** `alert_mail.rs` skips attachments and messages `> 1 MiB`, refuses messages failing exact allowlisted sender or topmost `Authentication-Results` DMARC/DKIM verification, strips recipient/owner/redacted PII and tracking URL parameters, and outputs untrusted `discovery_suggestions` only. `--alert-mail-check` prints aggregate structural metadata only (zero bodies, subjects, or personal addresses).
4. **Tier 1 (`VALARM`):** `crates/api/src/integrations/caldav/ics.rs` (`default_alarms` + `EventSpec`/`TodoSpec`) unit tests confirm valid RFC 5545 `BEGIN:VALARM ... END:VALARM` triggers with configured lead times for `interview`, `prep`, and `followup` (`VEVENT` and `VTODO`) items.
5. **Tier 2 (Web Push & CSP):**
   - `APP_CSP` sets `worker-src 'self'` and allows the explicit `career-os-sw` Trusted Types policy (unless EVO-25's documented Trusted Types fallback already removed `require-trusted-types-for`) while keeping `default-src 'self'`, `script-src 'self' 'report-sample'`, `object-src 'none'`, `frame-ancestors 'none'`, and `no-html-sinks.test.ts` green.
   - `web-push-native` encrypts payloads (`aes128gcm`) and signs ES256 VAPID headers; `WebPushClient` rejects private/loopback/tailnet/http endpoints via `is_public` + `Policy::none()`, caps response reads, and deletes `push_subscriptions` on `404`/`410`.
   - `alert_deliveries` prevents duplicate Web Push dispatches across repeated scheduler runs.
   - `web/public/sw.js` registers under Trusted Types and always calls `showNotification` on `push`.
6. **Tier 3 (Optional SMTP Digest):** When `SMTP_DIGEST_ENABLED=true`, startup fails closed unless `SMTP_HOST`, `SMTP_FROM`, and a single valid `SMTP_TO` are configured. `SmtpDigestClient` exposes only `send_digest(&self, &MorningDigest)` addressed strictly to `SMTP_TO`, deduplicates via `alert_deliveries` (`digest:YYYY-MM-DD`), and works against a stub/loopback transport.
7. **`.env`-Only Secrets & Gmail Removal:** `IMAP_PASSWORD`, `SMTP_PASSWORD`, and `VAPID_PRIVATE_KEY` are never stored in SQLite, redacted in `Debug`, and omitted from `/api/mail/status` and `/api/alerts/status`. `gmail.rs`, `sync/gmail.rs`, `AppState.gmail`, and `Kind::Draft` are removed.
8. **Migration & Tests:** `0015_imap_and_alerting.sql` migrates a pre-seeded database with zero data loss and zero parent table rebuilds; Rust, Web (`uiContract`, `tokenContrast`, `no-html-sinks`), and Playwright E2E (`E2E_PORT=18300`) pass.

### EVO-27b
9. **Complete Google Teardown (with Secrets Key Continuity):** `google_auth.rs`, `outside_writes.rs`, `confirm.rs`, `GOOGLE_CALLBACK_PATH` exemption, `AppState.cipher`, `/api/auth/google/*`, `/api/sync/google`, `/api/outside-writes`, `X-CareerOS-Confirm`, `GOOGLE_WRITES_ENABLED`, `OUTSIDE_WRITE_*`, `GOOGLE_*`, `GoogleCard`, `GoogleCallbackNotice`, `GoogleAuthPill`, `GoogleSyncPanel`, `OutsideWritesCard`, and `confirmedWrite` are deleted, while `crypto.rs`, `secrets.rs`, `aes-gcm`, `RateLimitedCode` (`UNLOCK_RATE_LIMITED`), and `SecretStore` fallback for `TOKEN_ENCRYPTION_KEY` / `CAREER_OS_TOKEN_KEY` stay intact so live sealed `integration_config` rows keep decrypting.
10. **CSRF Intact:** `POST`/`PUT`/`PATCH`/`DELETE` requests without `X-CareerOS-Client` or from cross-site origins still return `403`, verified in both Rust and Playwright (`basics.spec.ts`), and Apple Mail draft E2E checks remain covered.
11. **Clean Schema Migration:** `0017_drop_google_tables.sql` drops `oauth_tokens` and `outside_writes`, rebuilds leaf `email_drafts` without `gmail_draft_id` (preserving `uq_email_drafts_application_id` and existing drafts/jobs), and cleans stale Google settings/cursors.
12. **Full Verification & Hygiene:** Zero PII/secrets (`pii-scan.sh` / `gitleaks`), OpenAPI export valid, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, `cargo audit`, `npm run typecheck`, `npm test`, `npm run build`, and `E2E_PORT=18300` Playwright suite all pass.

---

## Docs Impact

- **New ADR-011** (*IMAP Drafts & Owner-Only Digest, Never Auto-Send*): documents the amendment of **ADR-003** replacing Gmail `gmail.compose` with IMAP `Drafts` `APPEND` + optional owner-only SMTP morning digest, plus `.env`-only secret storage.
- `docs/trust.md`: update Sections 1–5 to remove Google OAuth, `X-CareerOS-Confirm`, `GOOGLE_WRITES_ENABLED`, and `outside_writes`, while retaining EVO-29's `SECRETS_KEY` / `secrets.key` (`TOKEN_ENCRYPTION_KEY` legacy fallback), IMAP trust boundary, Web Push SSRF guard (`PublicOnly`), `worker-src 'self'` + `career-os-sw` Trusted Types policy, and SMTP owner-only digest guard.
- `docs/architecture.md`: remove residual Google OAuth diagram/sync references (`until EVO-27b`) and document `0017_drop_google_tables.sql`.
- `docs/glossary.md`: remove Google OAuth / `Google write guard` / `Outside write` entries and remaining `until EVO-27b` notes.
- `docs/adr/ADR-013-onboarding-and-secrets.md`: remove `"until EVO-27b"` caveats on `TOKEN_ENCRYPTION_KEY`.
- `README.md`, `.env.example`, `docker-compose.yml`: document `SECRETS_KEY` as the primary secrets key (keeping silent `TOKEN_ENCRYPTION_KEY` fallback in runtime for existing sealed DBs) and remove all `GOOGLE_*` / `OUTSIDE_WRITE_*` instructions. Note `.env` keeps `TOKEN_ENCRYPTION_KEY` (until rotated to `SECRETS_KEY`) and `VAPID_*` (until `push` moves into `integration_config`).
- `project/evolution.md` & `project/STATE.md`: mark EVO-27a and EVO-27b status upon completion.
