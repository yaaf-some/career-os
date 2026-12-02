# Project State (Elephant Handoff — career-os)

**Last updated:** 2026-12-02 · **Main:** `4e14cb2` (EVO-27a merged: #97–#101). **Live:** running this build, started locally for owner testing.
**Host:** **M2 Mac mini (16 GB, arm64)** running **OrbStack** (container-first for all app services; native macOS only when genuinely better, e.g. Metal GPU inference).

## Current Focus

- **EVO-27a is on `main`** (IMAP Apple Mail and drafts, `VALARM`, Web Push, owner-only SMTP digest, Settings cards). Owner is testing it live: mail and SMTP need real credentials in `.env`; push needs the installed iPhone PWA.
- **A3 (job-alert mail via IMAP) is deferred, an owner decision.** It needs EVO-18 PR 6 (posting guard, hits) and PR 7 (`DiscoveryRead` task, `--alert-mail-check` on real mail). `ImapClient::fetch_alert_messages` is ready for it. EVO-27b does not depend on it.
- **Not verified on real hardware:** IMAP against iCloud/Fastmail, Web Push on an iPhone Home Screen app, SMTP, light/dark review of the Mail and Alerts cards. The manual checklist is in `project/changes/EVO-27-imap-apple-alerting/plan.md`. Take a backup before deploying migration `0015`.
- **Linear:** older tickets brought up to date 2026-12-02 (EVO-24 to 28 are JOB-30 to JOB-35; EVO-29 is JOB-36; EVO-5 cancelled).
- **Active work: EVO-29 onboarding** (approved 2026-12-02, `project/changes/EVO-29-onboarding/`): six PRs, P1 secrets and live config first. P4 edits `docker-compose.yml`: stop for owner review there. Phone first, desktop second.
- **Next:** EVO-27b (final Google OAuth, `outside_writes` incl. `Kind::Draft`, `confirm.rs`, `TOKEN_ENCRYPTION_KEY` teardown) once EVO-27a is on `main`; then EVO-28, EVO-11, EVO-18.
- **EVO-28:** dedicated AI session for hybrid subscriptions (Claude, ChatGPT/Codex, Antigravity) + local runtimes (`llama.cpp`/Ollama/MLX start/stop & models folder) + AI scanning/writing rules.
- **EVO-18:** discovery fetch rules, API/HN dry run, storage, nightly runner & queue API shipped (#75, #77, #78, #81, #88); PR 4 (ATS probe) and PR 5 (web queue) are next, then PR 6 (suggestions + guard) and PR 7 (alert mail), which A3 waits on.
- **EVO-11:** approved spec & plan for relevance gates and a deterministic 4-part fit rubric (#85); PR 1 is ready.
- **Recently shipped:** EVO-26 Radicale CalDAV (#96), EVO-25 live Docs editor (#95), seams refactor (#94), EVO-24 single-user collapse (#92, #93), EVO-22 tactile redesign (#90), EVO-6 Litestream→Garage, EVO-7 lean scanner, EVO-10a local Ollama harness, EVO-12 tokens.
- **EVO-31 (RustiCal replaces Radicale, owner-approved 2026-12-02):** code is on `main` (#117: login hand-off, client paths, server-change safety, wizard step). The compose, init script, scan and docs PR is open for owner review (edits `docker-compose.yml`). Verified against the real image in a throwaway project; **not yet tried on an iPhone or Mac**. Deploy: backup first, `docker compose up -d`, `scripts/rustical-init.sh`, `tailscale serve --bg --https=5232 http://127.0.0.1:5232`, install the profile. Keep the old `radicale_data` volume until the owner confirms.
- **Live deploy:** `4e14cb2` images pulled from GHCR; migration `0015` applied; Radicale added and initialised; VAPID keys generated in `.env`. Pre-upgrade backup and `.env` copy are in `~/Backups/career-os/` (`env-pre-evo27a.bak`).

## Standing Gotchas

- **Container-first on OrbStack:** Keep services in Docker Compose on OrbStack; native macOS only for Metal GPU inference / host bridges.
- **Stacked PRs:** CI only runs on PRs into `main`. After the base squash-merges, run `git merge origin/main` into each stack branch in order, then retarget it. No rebasing, no force-push.
- **CSP:** `worker-src 'self'` and `trusted-types editor-paste career-os-sw` are in `APP_CSP` only; `/docs` keeps `worker-src 'none'`. Keep `UntrustedMarkdown` for job postings/emails.
- **Writes:** Non-`GET` requests still send `X-CareerOS-Client` (`web` / `test` / `cli`). Never auto-send emails; `SmtpDigestClient::send_digest` (to `SMTP_TO`) is the only outbound mail.
- **Live instance:** `docker compose -p career-os ...`; localhost calls need `AUTH_USER_HEADER` (`Tailscale-User-Login`).
- **Rust & E2E:** `cargo` is on `/opt/homebrew/opt/rustup/bin`. Two builds max (`CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-{a,b}`). E2E: `cd e2e && E2E_PORT=18300 npm test` (never 8080/8787/18100).
- **Shell:** macOS `sed` needs `sed -i ''` and has no `\b`; quote `--include='*.ts'` globs in zsh.
- **Git:** Never push to `main` or force-push; commit as `yaaf-some` noreply; zero PII/secrets (scan untracked files too).
