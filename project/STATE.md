# Project State (Elephant Handoff — career-os)

**Last updated:** 2026-12-02 · **Main:** `41c1a08` (EVO-25 #95 and EVO-26 #96 merged). EVO-27a is open as a stack of PRs.
**Host:** **M2 Mac mini (16 GB, arm64)** running **OrbStack** (container-first for all app services; native macOS only when genuinely better, e.g. Metal GPU inference).

## Current Focus

- **Active work: EVO-27a**, a stack of PRs, each based on the one before. Review and merge in order: **#97** (A1–A2 IMAP, drafts, mail rename) → **#98** (A4 `VALARM`) → **#99** (A5a Web Push, alerts routes, CSP) → **#100** (A5b owner-only SMTP digest) → **#101** (A6 web UI, `sw.js`, docs, E2E). CI has run on #97 only; the others run once retargeted to `main`.
- **A3 (job-alert mail via IMAP) is deferred, an owner decision.** It needs EVO-18 PR 6 (posting guard, hits) and PR 7 (`DiscoveryRead` task, `--alert-mail-check` on real mail). `ImapClient::fetch_alert_messages` is ready for it. EVO-27b does not depend on it.
- **Not verified on real hardware:** IMAP against iCloud/Fastmail, Web Push on an iPhone Home Screen app, SMTP, light/dark review of the Mail and Alerts cards. The manual checklist is in `project/changes/EVO-27-imap-apple-alerting/plan.md`. Take a backup before deploying migration `0015`.
- **Next:** EVO-27b (final Google OAuth, `outside_writes` incl. `Kind::Draft`, `confirm.rs`, `TOKEN_ENCRYPTION_KEY` teardown) once EVO-27a is on `main`; then EVO-28, EVO-11, EVO-18.
- **EVO-28:** dedicated AI session for hybrid subscriptions (Claude, ChatGPT/Codex, Antigravity) + local runtimes (`llama.cpp`/Ollama/MLX start/stop & models folder) + AI scanning/writing rules.
- **EVO-18:** discovery fetch rules, API/HN dry run, storage, nightly runner & queue API shipped (#75, #77, #78, #81, #88); PR 4 (ATS probe) and PR 5 (web queue) are next, then PR 6 (suggestions + guard) and PR 7 (alert mail), which A3 waits on.
- **EVO-11:** approved spec & plan for relevance gates and a deterministic 4-part fit rubric (#85); PR 1 is ready.
- **Recently shipped:** EVO-26 Radicale CalDAV (#96), EVO-25 live Docs editor (#95), seams refactor (#94), EVO-24 single-user collapse (#92, #93), EVO-22 tactile redesign (#90), EVO-6 Litestream→Garage, EVO-7 lean scanner, EVO-10a local Ollama harness, EVO-12 tokens.
- **Live deploy:** still on `ce3136c` (pre-overhaul). Backup `career-os-*-pre-job15.db`; image `career-os-app:pre-job15`.

## Standing Gotchas

- **Container-first on OrbStack:** Keep services in Docker Compose on OrbStack; native macOS only for Metal GPU inference / host bridges.
- **Stacked PRs:** CI only runs on PRs into `main`. After the base squash-merges, run `git merge origin/main` into each stack branch in order, then retarget it. No rebasing, no force-push.
- **CSP:** `worker-src 'self'` and `trusted-types editor-paste career-os-sw` are in `APP_CSP` only; `/docs` keeps `worker-src 'none'`. Keep `UntrustedMarkdown` for job postings/emails.
- **Writes:** Non-`GET` requests still send `X-CareerOS-Client` (`web` / `test` / `cli`). Never auto-send emails; `SmtpDigestClient::send_digest` (to `SMTP_TO`) is the only outbound mail.
- **Live instance:** `docker compose -p career-os ...`; localhost calls need `AUTH_USER_HEADER` (`Tailscale-User-Login`).
- **Rust & E2E:** `cargo` is on `/opt/homebrew/opt/rustup/bin`. Two builds max (`CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-{a,b}`). E2E: `cd e2e && E2E_PORT=18300 npm test` (never 8080/8787/18100).
- **Shell:** macOS `sed` needs `sed -i ''` and has no `\b`; quote `--include='*.ts'` globs in zsh.
- **Git:** Never push to `main` or force-push; commit as `yaaf-some` noreply; zero PII/secrets (scan untracked files too).
