# Project State (Elephant Handoff — career-os)

**Last updated:** 2026-12-02 · **Main:** `41c1a08` (EVO-25 #95 and EVO-26 #96 merged). EVO-27a is open as a stack of PRs.
**Host:** **M2 Mac mini (16 GB, arm64)** running **OrbStack** (container-first for all app services; native macOS only when genuinely better, e.g. Metal GPU inference).

## Current Focus

- **Active work: EVO-27a**, a stack of PRs, each based on the one before. Review and merge in order, then retarget the next to `main`: **#97** (A1–A2 IMAP, drafts, mail rename) → **#98** (A4 `VALARM`) → **#99** (A5a Web Push, alerts routes, CSP) → **#100** (A5b owner-only SMTP digest) → A6 (web UI: `sw.js`, `push.ts`, Mail and Alerts cards, E2E).
- **A3 (job-alert mail via IMAP) is deferred, an owner decision.** It needs EVO-18 PR 6 (posting guard, hits) and PR 7 (`DiscoveryRead` task, `--alert-mail-check` on real mail). `ImapClient::fetch_alert_messages` is ready for it. EVO-27b does not depend on it.
- **Not yet verified on real hardware:** IMAP against iCloud/Fastmail, Web Push on an iPhone Home Screen app, SMTP. The manual checklist is in `project/changes/EVO-27-imap-apple-alerting/plan.md`.
- **Next:** EVO-27b (final Google OAuth, `outside_writes`, `confirm.rs`, `TOKEN_ENCRYPTION_KEY` teardown) once EVO-27a is on `main`; then EVO-28, EVO-11, EVO-18.
- **Live deploy:** still on `ce3136c` (pre-overhaul). Backup `career-os-*-pre-job15.db`; image `career-os-app:pre-job15`. Take a backup before deploying migration `0015`.

## Standing Gotchas

- **Container-first on OrbStack:** Keep services in Docker Compose on OrbStack; native macOS only for Metal GPU inference / host bridges.
- **CSP:** Relax `worker-src` to `'self'` (Web Push) and `trusted-types 'none'` for the rich-text editor in EVO-25/27; keep `UntrustedMarkdown` for job postings/emails.
- **Writes:** Non-`GET` requests still send `X-CareerOS-Client` (`web` / `test` / `cli`). Never auto-send emails.
- **Live instance:** `docker compose -p career-os ...`; localhost calls need `AUTH_USER_HEADER` (`Tailscale-User-Login`).
- **Rust & E2E:** `cargo` is on `/opt/homebrew/opt/rustup/bin`. Two builds max (`CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-{a,b}`). E2E: `cd e2e && npm test` (ports 18100+, never 8080/8787).
- **Git:** Never push to `main` or force-push; commit as `yaaf-some` noreply; zero PII/secrets (scan untracked files too).
