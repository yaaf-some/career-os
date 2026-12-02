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
- **Rust + SQLite WAL backend:** Fast, low-footprint Axum service with encrypted OAuth token storage (`TOKEN_ENCRYPTION_KEY`) and structured pipeline/application state.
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
- `ALLOWED_AUTH_USER` — your Tailscale login (`tailscale status --json` → your `LoginName`, e.g. `you@example.com`). The older name `ALLOWED_TAILSCALE_USER` still works. Other users on your tailnet get 403 unless you add them in the app.
- `AUTH_USER_HEADER` — optional, default `Tailscale-User-Login`. Change it only to a header your proxy always replaces (see `docs/trust.md`).
- `AI_LOCAL_URL` — where the app reaches Ollama (step 3); the default `http://host.docker.internal:11434` fits Docker Desktop and OrbStack. Leave it empty to run with AI off
- `TOKEN_ENCRYPTION_KEY` — base64-encoded 32-byte key (`openssl rand -base64 32`); needed for Google OAuth. Leave empty to run without it (an invalid value stops the app at startup)
- `DATA_DIR` (optional) — host path to your private candidate data directory (mounted at `/data` so built-in profile and project doc editing can write back safely to `profile/*.md` and `profile/projects/*.md` for UID `65532`)

### 2. Start containers

```bash
docker compose -p career-os pull && docker compose -p career-os up -d
```

Published GHCR images are `linux/arm64` only (Apple Silicon / ARM Linux). On an x86_64 host, build locally instead: `docker compose up -d --build`.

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

**Memory.** On a 16 GB Mac the model needs about 6.5 GB while loaded and unloads after 5 idle minutes. Keep the Docker VM at its 3 GB setting. One call runs at a time for the whole household (`LOCAL_LLM_CONCURRENCY=1`); hourly scoring waits for the next hour when the model is busy or down.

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

### 4. Apple Calendar & Reminders (RustiCal CalDAV) & Google OAuth (optional)

**Apple Calendar & Reminders via RustiCal CalDAV:**

RustiCal ([lennart-k/rustical](https://github.com/lennart-k/rustical), AGPL-3.0, run unmodified as its own container) is one static binary with no shell. The setup wizard's Calendar step walks through this; the same steps by hand:

1. Start the stack, then make the login on the Mac that hosts it (idempotent, replaces the token when repeated, never prints it):
   ```bash
   docker compose -p career-os up -d
   ./scripts/rustical-init.sh
   tailscale serve --bg --https=5232 http://127.0.0.1:5232
   ```
   The script makes a calendar user with no password, makes an app token, and gives both to the app, which keeps the token sealed. Optional: `CALDAV_USER` (default `career_os`) and `CALDAV_PUBLIC_URL=https://your-mac-mini.your-tailnet.ts.net:5232`.
2. On your iPhone or Mac, open Career OS over the tailnet address, unlock with your passkey, and download the **calendar profile** from the wizard's Calendar step or Settings. Installing it adds Calendar (`interviews`) and Reminders (`followups`) in one go. On iPhone, install it from Safari: iOS does not install profiles from the Home Screen app.
3. Career OS syncs every 15 minutes (`CALDAV_SYNC_INTERVAL_MINUTES`) or immediately via Settings → **Sync now**.

Upgrading from the old Radicale setup: after `docker compose up -d`, run `./scripts/rustical-init.sh`. The first sync sees a new server and pushes every event and follow-up again; nothing is deleted. The old `radicale_data` volume is kept until you remove it.

**Apple Mail (IMAP), alerts and the morning digest:**

1. In `.env`, set `IMAP_HOST` (for example `imap.mail.me.com`), `IMAP_USER` and `IMAP_PASSWORD` (an app-specific password from your mail provider, never your main password). Career OS reads message headers and a short snippet every `MAIL_SYNC_INTERVAL_HOURS` (default `12`) without marking anything read; **Settings → Apple Mail → Sync mail now** runs it immediately. Confirmed email drafts are appended to your Drafts folder; you send them from Mail. Career OS never sends mail to anyone else.
2. Interview and prep events and follow-ups carry device alarms (`CALDAV_ALARM_INTERVIEW_MINUTES=60,15`, `CALDAV_ALARM_PREP_MINUTES=15`), so Apple Calendar and Reminders alert on your devices.
3. Push alerts: run `career-os-api --generate-vapid-keys` (for example `cargo run --bin career-os-api -- --generate-vapid-keys`), put the three `VAPID_*` values in `.env` (set `VAPID_SUBJECT` to an address you are happy to share with the push service), and restart. On an iPhone, open Career OS over the tailnet HTTPS URL, **Share → Add to Home Screen**, launch it from the Home Screen, then **Settings → Alerts → Enable push alerts**.
4. Optional morning digest, sent to you only: set `SMTP_HOST`, `SMTP_FROM`, `SMTP_TO` (one address), usually `SMTP_USER` and `SMTP_PASSWORD`, and `SMTP_DIGEST_ENABLED=true`. `SMTP_DIGEST_UTC` (default `13:00`) sets the time; quiet mornings send nothing unless `SMTP_DIGEST_SEND_EMPTY=true`. **Settings → Alerts → Send test digest** checks it.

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
| Update to the latest images | `docker compose -p career-os pull && docker compose -p career-os up -d` |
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

Restores need the same `TOKEN_ENCRYPTION_KEY` to read stored Google tokens (otherwise reconnect Google).

### 6. Add a household user

Each person gets their own data and their own Google account ([ADR-005](docs/adr/ADR-005-household-users.md)). The admin does three steps; the app can only check the last one.

1. **Tailscale:** invite them to your tailnet from the [Tailscale admin console](https://login.tailscale.com/admin/users). Note their login (for example `name@example.com`).
2. **Google Cloud:** while the OAuth app is in Testing mode, add their Google address as a test user on the [Audience page](https://console.cloud.google.com/auth/audience).
3. **Career OS:** Settings → **Household** → enter their name, Tailscale login and Google email → **Add person**. They show as *Setting up*, with these steps as a checklist.

Then send them the app link. They see a setup wizard: connect Google, pick or create a Drive folder, set targeting and skills, create blank profile Docs, and add job boards. Finishing makes them *Active*. **Turn off** blocks them on their next click and keeps their data. An unknown login sees a "not set up yet" page.

## Repository Structure

```text
career-os/
├── crates/                 # Rust workspace (Axum API, domain models, SQLite store)
├── web/                    # React 19 + TypeScript + Vite PWA
├── scanner/                # Node.js 26 ATS & job-board scanner service
├── deploy/
│   └── launchd/            # macOS launchd plist templates (Ollama, backup)
├── docs/                   # Charter, architecture, glossary, trust model, ADRs
├── project/                # Session handoff state and OpenSpec change proposals
├── .agents/skills/         # Cross-agent workflow skills (OpenSpec + GSD)
├── .claude/skills/         # Symlinks to .agents/skills/ for Claude Code parity
├── .github/workflows/      # Stack-filtered CI Gate, auto-merge, and GHCR release workflows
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
