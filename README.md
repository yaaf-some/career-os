# career-os

Self-hosted, single-user job-search operating system built for Apple Silicon and Linux via Docker Compose over Tailscale.

`career-os` pairs a Rust/Axum API + SQLite WAL core with a React 19 PWA, a containerized ATS/portal scanner, and a local model served by Ollama on the host, so prompts and profile data never leave the machine.

## Architecture

```mermaid
flowchart LR
    Client["Browser / Mobile PWA"] -->|HTTPS via Tailnet| TS["tailscale serve\n(Tailscale-User-Login header)"]
    TS -->|127.0.0.1:8080| App["career-os-app (Docker)\nAxum API + React 19 PWA"]
    App -->|SQLite WAL| DB[("career-os.db\n(/var/lib/career-os)")]
    App -->|http://scanner:8081| Scanner["career-os-scanner (Docker)\nATS & Portal Scanner"]
    App -->|http://host.docker.internal:11434| Ollama["Ollama (macOS host / launchd)\nlocal model, loopback only"]
    App -->|OAuth2 / encrypted tokens| Google["Google OAuth\n(legacy, removed in EVO-27b)"]
    App -->|http://rustical:4000| RustiCal["career-os-rustical (Docker)\nCalDAV Server"]
    Apple["Apple Calendar & Reminders"] -->|HTTPS Tailnet :5232| RustiCal
```

## Key Features

- **Single-user zero-trust ingress:** Binds exclusively to `127.0.0.1:8080` and authenticates requests via Tailscale identity headers (`AUTH_USER_HEADER`, admin `ALLOWED_AUTH_USER`).
- **Rust + SQLite WAL backend:** Fast, low-footprint Axum service with AES-256-GCM sealed connection settings (`SECRETS_KEY` / `{DATA_DIR}/secrets.key` / `TOKEN_ENCRYPTION_KEY`), passkey-guarded `/setup` & Settings unlock (`Unlocked`), and structured pipeline/application state.
- **Job workspace PWA:** A mobile-first React 19 app served by Axum (`STATIC_DIR=/app/static`): searchable job list and drag board, a page per job (overview, fit, activity, live resume and cover letter editor with manual versions & PDF print export), a swipe or list triage deck, a Today page with follow-ups and a weekly goal, sources and scoring rules edited in the app, and the Profile studio (editable Markdown docs on disk and saved job drafts). Light and dark themes, accent presets, and command palette.
- **Isolated scanner sidecar:** Internal-only Node.js container (`scanner:8081`) for zero-LLM-cost portal and ATS scraping.
- **Local AI only:** Scoring, evaluation, digests and tailoring run on a local model in Ollama ([ADR-007](docs/adr/ADR-007-local-only-ai.md)). Answers are schema-checked, and a tailored resume must cite your own profile facts or it is held back for review.
- **Source-of-truth discipline:** Fact-grounded resume and outreach generation with strict separation between system code and private candidate data.

## Quickstart

### 1. Configure environment

```bash
cp .env.example .env
```

Edit `.env` and set at minimum:
- `ALLOWED_AUTH_USER` — your Tailscale login (`tailscale status --json` → your `LoginName`, e.g. `you@example.com`). The older name `ALLOWED_TAILSCALE_USER` still works. Other tailnet logins receive 403.
- `AUTH_USER_HEADER` — optional, default `Tailscale-User-Login`. Change it only to a header your proxy always replaces (see `docs/trust.md`).
- `AI_LOCAL_URL` — where the app reaches Ollama (step 3); the default `http://host.docker.internal:11434` fits Docker Desktop and OrbStack. Leave it empty to run with AI off
- `SECRETS_KEY` (optional) — 32-byte base64 key (`openssl rand -base64 32`) used to seal in-app mail, digest, Web Push, and CalDAV secrets in SQLite. When both `SECRETS_KEY` and `TOKEN_ENCRYPTION_KEY` are empty, the app generates `{DATA_DIR}/secrets.key` (`0600`) automatically on first secret save.
- `TOKEN_ENCRYPTION_KEY` (optional) — legacy key for Google OAuth (`openssl rand -base64 32`) and fallback when `SECRETS_KEY` is unset (an invalid value stops the app at startup).
- `DATA_DIR` (optional) — host path to your private candidate data directory (mounted at `/data` so built-in profile/project doc editing writes safely under `profile/` and `secrets.key` persists for UID `65532`).

### 2. Start containers

```bash
docker compose -p career-os up -d --build
```

`app` and `scanner` use `pull_policy: never` and build locally on OrbStack (or Docker); third-party images (`garage`, `litestream`, `rustical`) are digest-pinned and pull automatically. For subsequent updates on `main`, use `bash scripts/deploy.sh --slug <name>` (see Operate).

Expose the local port privately on your tailnet:

```bash
tailscale serve --bg --https=8080 http://127.0.0.1:8080
```

Your instance will be reachable only on your tailnet at `https://your-mac-mini.your-tailnet.ts.net:8080` (use `tailscale serve --bg http://127.0.0.1:8080` instead for the root path if nothing else is served there). Set `GOOGLE_REDIRECT_URI` to that origin plus `/api/auth/google/callback` and add the same URI to your Google OAuth client.

### 3. Set up Ollama (macOS launchd)

All AI runs on a local model ([ADR-007](docs/adr/ADR-007-local-only-ai.md)). The app sends Ollama a prompt and a JSON schema and checks the answer; it never sends tools, and cloud models (`:cloud`) are refused at startup. Job posting text is treated as untrusted data ([docs/trust.md](docs/trust.md)).

```bash
# 1. Install Ollama and pull the model (about 6 GB)
brew install ollama
ollama serve &          # only for the pull; launchd runs it from step 2
ollama pull qwen3.5:9b
kill %1

# 2. Install the LaunchAgent, then edit it: replace every `your-user`
cp deploy/launchd/com.career-os.ollama.plist.example ~/Library/LaunchAgents/com.career-os.ollama.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.career-os.ollama.plist

# 3. Check it
curl -s http://127.0.0.1:11434/api/tags
```

Use the LaunchAgent or the Ollama desktop app, not both: both listen on port 11434. Ollama listens on host loopback only; the app container reaches it at `host.docker.internal:11434` (`extra_hosts: host-gateway`). Settings → AI shows whether the app can reach it and whether the model is loaded.

**Memory.** On a 16 GB Mac the model needs about 6.5 GB while loaded and unloads after 5 idle minutes. Keep the Docker VM at its 3 GB setting. One call runs at a time (`LOCAL_LLM_CONCURRENCY=1`); hourly scoring waits for the next hour when the model is busy or down.

App settings (`.env`):

| Variable | Default | Purpose |
|---|---|---|
| `AI_LOCAL_URL` | unset (AI off) | Ollama base URL |
| `AI_LOCAL_MODEL` | `qwen3.5:9b` | Local model tag; `:cloud` models are refused |
| `AI_LOCAL_NUM_CTX` | `8192` | Context window sent with every call |
| `AI_LOCAL_TIMEOUT_SECS` | `300` | Longest one call may take |
| `AI_LOCAL_SLOT_WAIT_SECS` | `180` | How long a call you started waits for a busy model before a 503 `LOCAL_AI_BUSY` |
| `LOCAL_LLM_CONCURRENCY` | `1` | Calls at once, shared by every user |
| `AI_CACHE_TTL_HOURS` | `168` | How long cached answers are kept (tailoring is never cached) |
| `AI_FACTS_TOP_K` | `25` | Profile facts offered to one tailor run |

After changing a model or prompt, the bench compares answers against a golden set: see `crates/api/prompts/README.md`.

### 4. First-run Setup Wizard (Passkey, Mail, Morning Email, Alerts, Calendar)

Open Career OS over your tailnet HTTPS URL (on iPhone, **Share → Add to Home Screen** first, then launch it). On first visit, the `/setup` **wizard** walks through every connection in order—with zero `.env` edits or container restarts required:

1. **Passkey:** Register a passkey (Face ID / Touch ID). It unlocks editing secrets, testing connections, generating push keys, and downloading the Apple Calendar profile for 15 minutes (`__Host-career_os_unlock`), while Tailscale remains the login gate.
2. **Apple Mail (IMAP):** Enter your address (autodetect fills provider host/port/TLS from a built-in table or your domain's HTTPS `autoconfig` XML without sending the local part) and an app-specific password. Career OS reads headers and a short snippet every `MAIL_SYNC_INTERVAL_HOURS` (default `12`) without marking anything read, and **Settings → Apple Mail** edits or syncs (`Sync mail now`) in place. Confirmed email drafts append to your Drafts folder; Career OS never sends mail to anyone else.
3. **Morning email (SMTP, optional):** Defaults to `08:00` in your device's local time zone (`SMTP_DIGEST_UTC` on the server), reusing your app password from step 2 and sending a brief plain-text summary solely to you (`SMTP_TO`). Edit anytime in **Settings → Morning email** (`Send test digest` verifies delivery).
4. **Alerts & Web Push:** Interview/prep events and follow-ups automatically carry offline `VALARM` reminders. For push alerts on iPhone, generate VAPID keys in the wizard (one tap) and allow notifications (second tap), then use **Settings → Alerts** to tune alert toggles and quiet hours (if keys are missing later, Settings → Alerts links back to `/setup`).
5. **Apple Calendar & Reminders (RustiCal CalDAV):**
   Run the one Mac host step to create the RustiCal app token and expose port `5232` over tailnet TLS (idempotent; seals the token directly into the app with no restart):
   ```bash
   docker compose -p career-os up -d
   ./scripts/rustical-init.sh
   tailscale serve --bg --https=5232 http://127.0.0.1:5232
   ```
   Then return to the wizard (or Settings) to download the **calendar profile** (`.mobileconfig`, adding `interviews` and `followups` in one tap). On iPhone, open that link in **Safari** rather than the Home Screen app so iOS installs the profile.

   Upgrading from the old Radicale setup: after `docker compose up -d`, run `./scripts/rustical-init.sh`. The first sync sees a new server and pushes every event and follow-up again; nothing is deleted. The old `radicale_data` volume stays until you remove it.

**Advanced / `.env` fallback:** Every connection setting can still be supplied in `.env` (see `.env.example`, or `career-os-api --generate-vapid-keys` for CLI VAPID keygen). Values saved in the app take precedence over `.env`, and Settings labels each group as **Set in the app** or **From .env (server file)**.

**Google OAuth (legacy; no longer used for mail, removed in EVO-27b):**


1. In your Google Cloud project (`Career-Ops`), keep the OAuth consent screen intentionally in **Testing mode** (add yourself as a test user; the PWA surfaces a 7-day countdown and `<24h` 1-click reconnect pill).
2. Add your callback URL (`https://your-mac-mini.your-tailnet.ts.net/api/auth/google/callback` or `http://localhost:8080/api/auth/google/callback` for local dev) to Authorized Redirect URIs.
3. Populate `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` in `.env`. Mail no longer goes through Google (see Apple Mail above), so you can skip this step. Profile docs, project write-ups, tailoring, and PDF export run locally inside Career OS without Google Drive, and Calendar & Reminders sync via RustiCal CalDAV above.

Optional Linear ops: set `LINEAR_API_KEY` and `LINEAR_TEAM_ID` (team UUID) and moving a job to **Applied** creates one Linear issue titled `Applied: <role> @ <company>` with the posting URL. Then restart:

```bash
docker compose up -d
```

### 5. Operate

| Task | Command |
| --- | --- |
| Build and deploy `main` locally | `bash scripts/deploy.sh --slug <name>` (backs up DB, builds on OrbStack, tags `:rollback`, checks `/readyz`, auto-rolls back on failure) |
| Run local CI gate on a PR | `scripts/ci-local.sh --pr N` (posts `local-ci/gate`; logs in `~/Library/Logs/career-os-ci/`) |
| Local CI watcher (launchd) | `cp deploy/launchd/com.career-os.ci.plist.example ~/Library/LaunchAgents/com.career-os.ci.plist` (replace `your-user`, `launchctl bootstrap gui/$(id -u) ...`) |
| Merge a green PR | `scripts/merge-pr.sh N` (squash-merges pinned to current green head; owner PRs labelled `automerge` merge via `ci-watch.sh`) |
| Queue heavy local checks | `scripts/queue.sh <command>` (shares the CI lock with gates and deploys) |
| Reset passkey setup (recovery) | `docker compose -p career-os exec app /app/career-os-api --reset-setup` (clears passkeys/account claim only; keeps secrets and data) |
| Status / logs | `docker compose -p career-os ps` · `docker compose -p career-os logs -f app` |
| Import an old career-ops data dir (sources are created **disabled**) | `node scanner/tools/import-career-ops.mjs ~/career-data https://your-mac-mini.your-tailnet.ts.net:8080` (`--dry-run` to preview, `--enable-sources` to enable) |
| Back up now | `scripts/backup-db.sh` (snapshot → `~/Backups/career-os/`, integrity-checked, 14 days kept) |
| Nightly backup | copy `deploy/launchd/com.career-os.backup.plist.example` to `~/Library/LaunchAgents/com.career-os.backup.plist`, replace `your-user`, `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.career-os.backup.plist` |
| Restart Ollama | `launchctl kickstart -k gui/$(id -u)/com.career-os.ollama` |
| Update the model | `ollama pull qwen3.5:9b` (the next call loads it) |
| Google reconnect | Testing mode expires every 7 days: Settings → Reconnect Google OAuth |

**Restore a backup** (replaces the live database):

```bash
docker compose -p career-os stop app
docker run --rm -v career-os_career_os_db:/v -v ~/Backups/career-os:/b:ro alpine:3 \
  sh -c 'cp /b/career-os-YYYYMMDDTHHMMSSZ.db /v/career-os.db && rm -f /v/career-os.db-wal /v/career-os.db-shm && chown 65532:65532 /v/career-os.db'
docker compose -p career-os start app
```

Restores need the same `SECRETS_KEY` / `${DATA_DIR}/secrets.key` (and `TOKEN_ENCRYPTION_KEY` if used) to read sealed connection secrets and legacy Google tokens.

## Repository Structure

```text
career-os/
├── crates/                 # Rust workspace (Axum API, domain models, SQLite store)
├── web/                    # React 19 + TypeScript + Vite PWA
├── scanner/                # Node.js 26 ATS & job-board scanner service
├── deploy/
│   └── launchd/            # macOS launchd templates (CI watcher, backup, restore drill, Ollama, AI bridge)
├── scripts/                # Local CI gate, watcher, merge, deploy + rollback, queue, backup, PII scan, rustical-init
├── docs/                   # Charter, architecture, glossary, trust model, ADRs
├── project/                # Session handoff state and OpenSpec change proposals
├── .agents/skills/         # Cross-agent workflow skills (OpenSpec + GSD)
├── .claude/skills/         # Symlinks to .agents/skills/ for Claude Code parity
├── .github/                # Dependabot config, CODEOWNERS, PR template (CI workflows retired)
├── Dockerfile              # Multi-stage build (Node 26 web + cargo-chef Trixie + Distroless Debian 13)
├── scanner.Dockerfile      # Minimal node:26-alpine image for scanner sidecar
├── docker-compose.yml      # Local single-user stack (app + scanner)
└── .env.example            # Documented runtime configuration template
```

## Development

- **Rust API:** `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`
- **Web PWA:** `cd web && npm ci && npm run typecheck && npm test && npm run build`
- **Scanner:** `cd scanner && npm ci && npm test`

## License

[MIT](LICENSE)
