# Project State (Elephant Handoff — career-os)

**Last updated:** 2026-12-01 · **Main:** `7f7b317` (PRs #90, #91, #92, #93 merged; EVO-24 complete).
**Host:** **M2 Mac mini (16 GB, arm64)** running **OrbStack** (container-first for all app services; native macOS only when genuinely better, e.g. Metal GPU inference).

## Current Focus

- **Active work:** EVO-25/26/27 specs (`docs/evo-25-26-27-specs`) and the behavior-preserving seams refactor (`refactor/evo-25-27-seams`) so EVO-25, EVO-26, and EVO-27 can land cleanly without merge conflicts.
- **Upcoming Track G (`EVO-25`–`EVO-28`):**
  - **EVO-25:** Built-in live rich-text/Markdown Docs editor + PDF export + writable profile/project docs folder (replaces Google Docs/Drive).
  - **EVO-26:** Self-hosted Radicale CalDAV container on OrbStack for native Apple Calendar & Reminders sync (replaces Google Calendar).
  - **EVO-27:** Split into **27a** (direct IMAP for Apple Mail + CalDAV alarms, PWA Web Push, optional SMTP digest; `[EVO-26]`) and **27b** (final Google OAuth, write guards & `outside_writes` teardown; `[EVO-25, EVO-26, EVO-27a]`).
  - **EVO-28:** Dedicated future AI session for hybrid subscriptions (Claude, ChatGPT/Codex, Antigravity) + local runtimes (`llama.cpp`/Ollama/MLX start/stop & models folder) + AI scanning/writing rules.
- **Recently shipped on `main`:**
  - **EVO-24 (#92, #93):** Removed Linear, Google Maps/Commute, and Household Users; collapsed back to a single SQLite database.
  - **EVO-22 (#90):** Full tactile redesign + dedicated tabbed `/ai` control center UI.
  - **EVO-18 (#75, #77, #78, #81, #88):** Discovery fetch rules, API/HN dry run, storage, nightly runner & queue API (PR 4 ATS probe & PR 5 Web queue next).
  - **EVO-11 (#85):** Approved spec & plan for relevance gates & deterministic 4-part fit rubric (PR 1 ready).
  - **EVO-6 (#63)** Litestream → Garage, **EVO-7 (#66, #67)** lean Rust scanner, **EVO-10a (#65, #68)** local Ollama harness, **EVO-12 (#61)** tokens.
- **Live deploy:** still on `ce3136c` (pre-overhaul). Backup `career-os-*-pre-job15.db`; image `career-os-app:pre-job15`.

## Next

1. Merge `refactor/evo-25-27-seams` and `docs/evo-25-26-27-specs` (EVO-25/26/27 specs).
2. Execute **EVO-25** (live Docs editor) and **EVO-26** (Radicale CalDAV) on the clean single-user base.
3. Execute **EVO-27a** (IMAP + Apple-native alerting), then **EVO-27b** (final Google OAuth/guard teardown), and schedule **EVO-28** (plus EVO-11 / EVO-18).

## Standing Gotchas

- **Container-first on OrbStack:** Keep services in Docker Compose on OrbStack; native macOS only for Metal GPU inference / host bridges.
- **CSP:** Relax `worker-src` to `'self'` (Web Push) and `trusted-types 'none'` for the rich-text editor in EVO-25/27; keep `UntrustedMarkdown` for job postings/emails.
- **Writes:** Non-`GET` requests still send `X-CareerOS-Client` (`web` / `test` / `cli`). Never auto-send emails.
- **Live instance:** `docker compose -p career-os ...`; localhost calls need `AUTH_USER_HEADER` (`Tailscale-User-Login`).
- **Rust & E2E:** `cargo` is on `/opt/homebrew/opt/rustup/bin`. Two builds max (`CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-{a,b}`). E2E: `cd e2e && npm test` (ports 18100+, never 8080/8787).
- **Git:** Never push to `main` or force-push; commit as `yaaf-some` noreply; zero PII/secrets (scan untracked files too).
