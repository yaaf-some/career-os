# ADR-011: IMAP Drafts & Owner-Only Digest, Never Auto-Send

- **Status:** Accepted (2026-12-02, EVO-27a). Amends [ADR-003](ADR-003-gmail-drafts-never-send.md). See `project/changes/EVO-27-imap-apple-alerting/spec.md`.

## Context

[ADR-003](ADR-003-gmail-drafts-never-send.md) established the core outreach invariant for Career OS: the application may prepare and store email drafts for the user to review, and must **never** send emails to recruiters or employers autonomously. Originally, Career OS implemented this through Google's Gmail API (`gmail.readonly` + `gmail.compose` OAuth tokens encrypted in SQLite via `TOKEN_ENCRYPTION_KEY`), which subjected the self-hosted Mac mini deployment to Google OAuth Testing-mode's weekly 7-day re-authentication loop.

With built-in live Docs editing (EVO-25, [ADR-009](ADR-009-built-in-live-docs-editor.md)) and Radicale CalDAV for Apple Calendar & Reminders (EVO-26, [ADR-010](ADR-010-radicale-caldav.md)) replacing Google Drive and Google Calendar, email sync and draft saving move directly to standard IMAP so drafts appear immediately in Apple Mail on macOS and iOS. At the same time, replacing Gmail means the owner needs reliable Apple-native alerting across Mac and iPhone: local `VALARM` notifications in Calendar/Reminders, built-in Web Push for the installed Safari PWA, and an optional daily morning summary email delivered solely to the owner.

## Decision

1. **Direct IMAP for Apple Mail (`crates/api/src/integrations/imap.rs`):**
   - Career OS connects over implicit TLS (`IMAP_PORT=993`, `tokio-rustls` + `webpki-roots`) with an app-specific password stored exclusively in `.env` (`IMAP_HOST`, `IMAP_USER`, `IMAP_PASSWORD`).
   - Reading `INBOX` and `Sent` uses `BODY.PEEK` so syncing recruiter replies and job-alert emails never flips `\Seen` flags in Apple Mail.
   - `ImapClient` has **zero send capability**. Confirmed drafts (`POST /api/jobs/{id}/email-draft` with `confirmed: true`) save locally in SQLite first, sanitize headers against CR/LF injection, build an RFC 5322 `text/plain` UTF-8 message via `lettre::Message::builder()`, and `APPEND` to the IMAP `\Drafts` mailbox with `\Draft \Seen` flags. Updating an existing confirmed draft appends the replacement message before best-effort expunging the prior `imap_uid`, ensuring a network failure never loses a draft.
   - Because IMAP syncs replies without Gmail URLs, Career OS never emits `https://mail.google.com/...` links or non-HTTP `message://` URIs (`docs/trust.md` §3).

2. **Optional Owner-Only SMTP Morning Digest (`crates/api/src/integrations/smtp.rs`):**
   - When `SMTP_DIGEST_ENABLED=true`, startup fails closed unless `SMTP_HOST`, `SMTP_FROM`, and a single validated email address `SMTP_TO` are configured in `.env`.
   - `SmtpDigestClient` exposes **only** `send_digest(&self, digest: &MorningDigest)`, which builds a `text/plain; charset=UTF-8` summary addressed exclusively to `self.to` (`SMTP_TO`). There is no generic `send(to, ...)` method anywhere in the crate.
   - Deliveries are deduplicated per UTC day via `alert_deliveries` (`('smtp_digest', 'digest:YYYY-MM-DD')`).

3. **`.env`-Only Credentials & Tiered Apple-Native Alerting:**
   - `IMAP_PASSWORD`, `SMTP_PASSWORD`, and `VAPID_PRIVATE_KEY` live exclusively in `.env`, implement redacted `Debug` formatting, are never written to SQLite, and are never returned by `/api/mail/status`, `/api/alerts/status`, or `/api/settings`.
   - **Tier 1:** CalDAV `VALARM` (`ACTION:DISPLAY`) triggers attached by `default_alarms` in `integrations/caldav/ics.rs` fire offline native alerts on Mac and iPhone.
   - **Tier 2:** Built-in pure-Rust VAPID ES256 + RFC 8291 `aes128gcm` Web Push (`sad-web-push` `default-features = false` over a `PublicOnly` SSRF-guarded `reqwest` client with `redirect::Policy::none()` and a 64 KiB response cap) alerts the installed Safari PWA without third-party push relays. `APP_CSP` sets `worker-src 'self'` and allows the explicit `career-os-sw` Trusted Types policy for `/sw.js`.
   - **Tier 3:** Optional owner-only SMTP morning digest summarizes replies needing attention, today's agenda, due follow-ups, and top new matches without raw email bodies or JD prose.

## Consequences

**Positive**

- Drafts written in Career OS appear natively in Apple Mail's Drafts folder across Mac and iPhone with zero Google OAuth re-authentication loops.
- The "never auto-send to external recipients" invariant is enforced structurally at the type/module boundary: `ImapClient` only speaks IMAP (`APPEND`), and `SmtpDigestClient` can address only `self.to` (`SMTP_TO`).
- Tiered alerting works offline (`VALARM`), interactively in the Safari PWA (Web Push), and as a daily summary (SMTP digest) while keeping all credentials out of SQLite and backups.

**Trade-offs and residual risks**

- The owner uses an app-specific password (or scoped credential) for IMAP/SMTP in `.env` on the host.
- Updating a confirmed draft creates a new IMAP UID on `APPEND` and best-effort expunges the previous UID; if the user already sent or deleted the draft in Apple Mail, expunging the old UID is safely skipped.
- A host compromise with access to `.env` could read `SMTP_PASSWORD` directly; enforcing owner-only addressing inside Career OS prevents application code or prompt injection from ever emailing third parties.
