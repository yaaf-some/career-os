# Architecture

`career-os` uses a split-plane architecture separating the persistent Rust API/UI core, an isolated ATS scanner container, and a local model served by Ollama on the host.

## System Topology

```mermaid
flowchart TB
    User["User Browser / Mobile PWA"] -->|HTTPS Tailnet| Tailscale["tailscale serve\nInjects Tailscale-User-Login"]
    Tailscale -->|127.0.0.1:8080| App["app container (distroless)\ncareer-os-api (Axum) + /app/static (React 19 PWA)"]
    App -->|Single SQLite WAL database| DB[("career_os_db volume\n/var/lib/career-os/career-os.db")]
    App -->|Confined writable bind mount| Data["${DATA_DIR}:/data\nEditable profile & project Markdown + secrets.key"]
    App -->|Internal Docker network\nhttp://scanner:8081| Scanner["scanner container (node:26-alpine)\nsrc/server.mjs"]
    App -->|host.docker.internal:11434\n/api/chat, JSON schema, no tools| Ollama["Host launchd Ollama\n127.0.0.1:11434, local model"]
    App -->|Internal Docker network\nhttp://rustical:4000| RustiCal["rustical container (0.20.1)\nCalDAV (interviews VEVENT + followups VTODO)"]
    Apple["Apple Calendar & Reminders\n(macOS / iOS)"] -->|HTTPS Tailnet :5232\ntailscale serve (app token)| RustiCal
```

## Components

| Component | Runtime | Responsibility |
| --- | --- | --- |
| `career-os-api` | Rust (`crates/`), `gcr.io/distroless/cc-debian13:nonroot` (digest-pinned, UID 65532, `--healthcheck` probe, SIGTERM-graceful) | HTTP API, static PWA serving, SQLite WAL state, Tailscale owner verification + passkey unlock, AES-GCM secret encryption (`SECRETS_KEY` / `TOKEN_ENCRYPTION_KEY` / `secrets.key`), live integration reload, scanner orchestration, and the local AI harness. |
| `web` | React 19 + Vite + TypeScript (`web/`) | Compiled into `/app/static` at image build time; a mobile-first, warm and colorful PWA built on `@base-ui/react` (`coss ui` copy-and-own primitives): Jobs (list and drag board), a workspace per job, triage deck, Today, Files, Sources and Settings, with a command palette, Quick add, light and dark themes and density. Styling uses one semantic token layer in `web/src/index.css` (Warm Paper light, Monochrome dark) exposed as Tailwind utilities; `uiContract.test.ts` and `tokenContrast.test.ts` enforce the UI contract in `AGENTS.md` (EVO-12). |
| `scanner` | Node.js 26 LTS (`scanner/`, `node:26-alpine`) | Internal-only sidecar on port `8081` (no host port binding) handling ATS API polling and HTML job-board fetching. |
| `rustical` | RustiCal `0.20.1` (`ghcr.io/lennart-k/rustical`, digest-pinned, `FROM scratch`, `read_only`) | Self-hosted CalDAV server (`127.0.0.1:${RADICALE_HOST_PORT:-5232}:4000`, `rustical_data` volume) holding separate `interviews` (`VEVENT`) and `followups` (`VTODO`) collections for Apple Calendar & Reminders ([ADR-012](adr/ADR-012-rustical-caldav.md), replaced Radicale from [ADR-010](adr/ADR-010-radicale-caldav.md)). |
| Ollama | Host process (`launchd`, `deploy/launchd/com.career-os.ollama.plist.example`) | Serves the local model on `127.0.0.1:11434`: one call at a time, one model in memory, unloaded after 5 idle minutes. The only AI backend. See [ADR-007](adr/ADR-007-local-only-ai.md). |

## Network & Storage Boundaries

- **Ingress:** Only `127.0.0.1:8080` (app) and `127.0.0.1:${RADICALE_HOST_PORT:-5232}` (RustiCal) are published on the host loopback. Remote access is mediated exclusively by `tailscale serve`.
- **Internal network:** `scanner` (`http://scanner:8081`) and `rustical` (`http://rustical:4000`) are reachable to `app` on the Compose bridge network, alongside `garage` (S3 on `3900`) and `litestream` (no ports), the backup services (EVO-6). `app` has no `depends_on` on `rustical`.

## Local AI (EVO-10)

See [ADR-007](adr/ADR-007-local-only-ai.md) and [trust.md](trust.md) section 4. Code: `crates/api/src/ai/`.

- **One seam:** every call goes through `AppState::ai_complete::<T>` (`engine.rs`): prompt file, cache, slot, model call, validation with one retry, audit row. The cache and audit row are in the caller's database. `local.rs` is the only Ollama client, and holds the slot that all users share. `mock.rs` serves demo mode and tests.
- **Wait policy:** `Wait::Batch` (hourly scoring, doc digests) gets `Routed::QueuedLocal` when the model is down or busy; jobs stay `pending_scoring`, and the `sync_runs` row is `partial`. `Wait::Interactive` gets `503 LOCAL_AI_UNAVAILABLE`, or `503 LOCAL_AI_BUSY` after `AI_LOCAL_SLOT_WAIT_SECS` (180: it must outlast the call holding the slot, which can be the longest task, tailoring). A reply that stays invalid or truncated is a `502` naming `LOCAL_AI_INVALID` or `LOCAL_AI_TRUNCATED`.
- **Tasks:** `job-score` (one job per call), `job-eval` (A–G), `doc-digest`, `tailor`, and `jd-extract` (schema, prompt and quote check only; EVO-11 stores its result). Prompts and schemas are in `crates/api/prompts/`.
- **Small context:** `posting.rs` strips boilerplate and caps the posting. `facts.rs` splits the tailoring dossier into facts with stable IDs (`profile_facts` plus an FTS5 index, refreshed when a tailor run uses it) and picks the top `AI_FACTS_TOP_K` for the job. The prompt shows them as `F1`…`Fn`, mapped back to the stable IDs before `grounding.rs` checks the result (`claims.rs` reads its words and numbers).
- **Status:** `GET /api/ai/status` reports whether the model is reachable, installed, loaded and busy, plus the caller's AI calls over the last 24 hours. The footer chip, the offline banner and Settings → AI read it.
- **Storage:** migration `0011_local_ai.sql` allows tier `local`, adds `task`, `outcome`, `prompt_version` and `think` to the audit rows, lets a tailor version exist without Docs, and adds `ai_cache` (purged daily, TTL `AI_CACHE_TTL_HOURS`).

## In-process scanner (EVO-7, not wired in)

`crates/api/src/scanner/` is a Rust scanner for Greenhouse, Ashby, Lever, Paylocity and any page with `JobPosting` ld+json ([ADR-006](adr/ADR-006-in-process-scanner.md)). **Scans, Quick add and description fetches still use the `scanner` sidecar.** The module's output has no posting guard, so nothing may save it before EVO-8.

A Greenhouse board over the body cap with `content=true` is listed again without it, and cities hidden behind "Hybrid" and the like come from `/offices` (best effort). Those postings have no description until the posting-detail fetch.

Its only caller is a temporary command, removed in EVO-9, that compares it with the sidecar. It opens one database read-only, sends the enabled sources to both, and prints counts per provider. It runs in the app container, which is where the sidecar can be reached:

```bash
# Only after an owner-approved deploy, with a database backup taken first.
docker compose -p career-os exec app /app/career-os-api --scan-shadow
```

- `--db <user id>` reads another household user's database (ids: `--list-dbs`). The default is the admin's.
- `--verbose` adds one line per board, with company names and errors. Keep that output in your terminal: only provider totals may go on a pull request.
- `lost-boards` counts boards the sidecar reads and the Rust scanner can't. `only-node` and `only-rust` count postings one side found; boards change, so one rerun is fair.
- Title and location are compared for every posting both sides found. Work model, date and description are compared only where the sidecar accepted the posting under its default filters.
- Expect `date` differences on Greenhouse, Ashby and Lever. The Rust scanner reads their posting dates correctly. The sidecar drops them: its providers pass `postedAt` as a number, which `toIsoOrNull` turns into `null`, so live jobs from these boards have no `posted_at` and no age cutoff. EVO-8's switch-over fixes this.

## Discovery (EVO-18, being built)

See [ADR-008](adr/ADR-008-ai-led-discovery.md) and [trust.md](trust.md) section 5. Code: `crates/api/src/discovery/`.

- **Built:** the fetch rules (`policy.rs`), the targets file's `discovery:` block and filter (`settings.rs`, `filter.rs`), API clients for four sources (`sources/`), storage (`store.rs`), the nightly run (`runner.rs`) and the queue routes (`routes/discovery.rs`). **The run has no source yet.** The sources run only from `--discovery-dry-run`, which saves nothing. There is no web page for the queue yet.
- **Nightly run:** with `DISCOVERY_ENABLED=true`, the scheduler waits for `DISCOVERY_START_UTC`, then runs each user whose targets turn discovery on, one after another, until the window (`DISCOVERY_WINDOW_MINUTES`) closes. No request may start after that. A missed start, or a restart during the window, waits for the next night. Each run is a `discovery_runs` row with counts per source. Every night, for each active user, old suggestions expire (30 days) and old hits are deleted (90 days); that needs the kill switch on.
- **Storage:** migration `0012_discovery.sql` adds `discovery_source_state`, `discovery_runs`, `discovery_queries`, `discovery_boards`, `discovery_hits`, `discovery_suggestions` and `jobs.discovered_via`, in each user's database.
- **Queue:** `GET /api/discovery` returns the open suggestions, the last run and each source's state. `POST /api/discovery/suggestions/{id}/approve` and `/reject` decide one; a second decision gets `409 SUGGESTION_CLOSED`. At most 30 job, 10 board and 5 query suggestions are added a night.
- **Dedupe:** a job whose ATS posting or URL key is already saved isn't suggested, and approving one saved since then links it. The same company, title and place only mark a possible duplicate. A suggestion's key stays after any decision, so it never returns.

## Single-User Auth, Onboarding & Secrets (EVO-24 / EVO-29)

See [ADR-013](adr/ADR-013-onboarding-and-secrets.md) and [trust.md](trust.md) sections 1–2.

- **Single database:** EVO-24 collapsed household multi-tenancy (`career-os-control.db`, `users/<id>/data.db`) into the single `career-os.db` (`DATABASE_URL`) inside `career_os_db`. Non-owner logins receive `403 NOT_A_USER`.
- **Request path:** `tailscale serve` → security headers (`middleware/security_headers.rs`, outermost) → Tailscale login verification (`middleware/auth.rs`, `AUTH_USER_HEADER` vs `ALLOWED_AUTH_USER`) → CSRF check (`X-CareerOS-Client`, `Sec-Fetch-Site` / `Origin`) → optional `Unlocked` extractor (`middleware/unlock.rs`, `401 UNLOCK_REQUIRED`) → handlers on `AppState`.
- **Probes (EVO-3):** `/healthz` is liveness (always `200`). `/readyz` takes a write lock on `career-os.db` (`BEGIN IMMEDIATE` then `ROLLBACK`, 250 ms lock wait, 1 s cap) and returns `200` or `503` with booleans only. Neither needs a login.
- **Account, passkey & unlock (`crates/api/src/account.rs`, `routes/account.rs`, `0016_onboarding.sql`):**
  - `account` (single row, `id = 1`) binds to `ALLOWED_AUTH_USER` and pins `rp_id` on first passkey claim (`409 PASSKEY_HOST_CHANGED` on another host). `passkeys` stores WebAuthn credentials (`webauthn-rs` `0.6.2`). `unlock_sessions` stores SHA-256 `token_hash` for 15-minute non-sliding sessions (`__Host-career_os_unlock` over HTTPS, `career_os_unlock` on HTTP localhost).
  - Routes: `GET /api/setup/status`, `POST /api/setup/passkey/{start,finish}`, `POST /api/setup/complete` (`Unlocked`), `POST /api/unlock/{start,finish}`, `POST /api/lock`, `GET /api/passkeys`, `DELETE /api/passkeys/{id}` (`Unlocked`; refuses `409 LAST_PASSKEY`).
  - Host recovery: `career-os-api --reset-setup` drops `unlock_sessions`, `passkeys`, and `account` without touching `integration_config` or data.
- **Secrets & live integrations (`crates/api/src/secrets.rs`, `integrations/live.rs`, `routes/integrations.rs`):**
  - `SecretStore` seals secrets in `integration_config` with AES-256-GCM using `SECRETS_KEY`, then `TOKEN_ENCRYPTION_KEY` / `CAREER_OS_TOKEN_KEY`, else auto-created `{DATA_DIR}/secrets.key` (`0600`).
  - `LiveIntegrations` (`Arc<RwLock<Arc<IntegrationSet>>>` on `AppState`) layers in-app overrides over `.env` (`App` > `Env` > `Unset`) and refreshes via `state.reload_integrations()` on saves, deletes, VAPID generation, `GET /api/integrations`, and CalDAV sync ticks (sync intervals still read at startup).
  - Routes: `POST /api/setup/detect/mail`, `GET /api/integrations`, `PUT /api/integrations/{group}`, `DELETE /api/integrations/{group}`, `POST /api/integrations/{mail,smtp}/test`, `POST /api/integrations/push/generate`, `GET /api/integrations/caldav/profile.mobileconfig` (`Unlocked`, `Cache-Control: no-store`).
- **Setup & Settings UI (`web/src/features/setup/`, `web/src/features/settings/`):** `/setup` wizard (`passkey`, `mail`, `digest`, `alerts`, `calendar`, `done`; non-blocking `FirstRunOffer` stored in `career-os.setup-dismissed`), `UnlockProvider` (`withUnlock`), `AccountCard`, and `/settings?edit=mail|digest` edit sheets (Alerts edit sheet deferred; links to `/setup` when push keys are missing).
- **Backups:** `career-os-api --list-dbs` / `--list-dbs --paths` list `career-os.db`; `--backup-stdout` streams a snapshot for `scripts/backup-db.sh` (`career-os-<stamp>.db`).

## Mail & CalDAV Sync & Linking (EVO-26, EVO-27, EVO-31)

- **Mail sync (EVO-27a, [ADR-011](adr/ADR-011-imap-drafts-and-owner-digest.md)):** `sync/imap.rs` reads the inbox and Sent over IMAP every `MAIL_SYNC_INTERVAL_HOURS` (default 12; Settings → **Sync mail now**, `POST /api/sync/mail`) under `mail_sync_lock`, records a `mail_sync` run, and links threads to applications. Gmail OAuth sync is gone.
- **Apple Calendar & Reminders via RustiCal CalDAV (EVO-26, server swapped in EVO-31, [ADR-012](adr/ADR-012-rustical-caldav.md)):**
  - `crates/api/src/integrations/caldav/` (`icalendar` `0.17.17` + `roxmltree` `0.21.2`) provisions two collections with explicit `C:supported-calendar-component-set` filters for Apple compatibility under the base address `http://rustical:4000/caldav/principal`: `/<username>/interviews/` (`VEVENT`) and `/<username>/followups/` (`VTODO`), using `PROPFIND` `getctag` / `getetag`, `REPORT calendar-multiget`, and `If-Match` `PUT`s.
  - Background sync runs every `CALDAV_SYNC_INTERVAL_MINUTES` (default `15`, clamped `1..=1440`) and manually via Settings → **Apple Calendar & Reminders** (`POST /api/sync/caldav`, `GET /api/caldav/status`) under a dedicated `caldav_sync_lock` (`caldav_sync_runs` + `caldav_todos` + `0014_caldav_radicale.sql`).
  - All local writes (`POST /api/jobs/{id}/calendar-reminder`, `DELETE /api/calendar-events/{id}`, `PATCH /api/tracker`, `POST /api/jobs/{id}/follow-up/done`) commit in SQLite first (`pending_push` / `pending_delete`) and flush to the CalDAV server best-effort; if it is unconfigured or offline, the app stays healthy and dirty rows flush when it returns. When the server itself changes (a different address or user, as in the Radicale to RustiCal swap), the sync stores a server fingerprint, forgets hrefs, etags and ctags, and queues every synced row to be pushed again, so a new empty server can never make the first pull delete local rows. `EventSpec` and `TodoSpec` expose `alarms: Vec<AlarmSpec>` and `default_alarms()` as an extension hook for EVO-27a `VALARM` notifications.
  - Expose host port `127.0.0.1:5232` over HTTPS on the tailnet via `tailscale serve --bg --https=5232 http://127.0.0.1:5232` and add one CalDAV account in macOS/iOS Internet Accounts.
- **Linking** (`crates/api/src/sync/link.rs`, no AI): after each sync, a mail thread links when the company name appears in the subject, or when the sender is the company/job-board/ATS and the company appears in the snippet. An event or follow-up `VTODO` links via `relink_caldav` when its title names the company. Event times normalize to UTC; deleted CalDAV `VEVENT`s prune only `source = 'caldav' AND sync_state = 'synced'` rows (preserving historical `'gcal'` rows). Manual links (`link_source='manual'`) are never overwritten.
- **Read surfaces:**
  - `GET /api/today` (see Job Workspace below).
  - `GET /api/tracker` and `PATCH /api/tracker` (updates/clears `caldav_todos` when `nextFollowUpAt` changes).
  - `GET /api/jobs/{id}` includes `mail_threads`, `calendar_events` (with `location`, `source`, `sync_state`) and `mail_draft`.
  - **Writes:** `POST /api/jobs/{id}/email-draft` saves the draft locally and, when confirmed, appends it to Apple Mail Drafts over IMAP (never sent, [ADR-011](adr/ADR-011-imap-drafts-and-owner-digest.md); `409 MAIL_NOT_CONFIGURED` keeps the local text). `POST /api/jobs/{id}/calendar-reminder` saves an `interview` / `prep` `VEVENT` (with optional `location`) or a `followup` `VTODO` + `next_followup_at` locally without a Google confirm dialog, syncing best-effort to RustiCal; `DELETE /api/calendar-events/{id}` removes scheduled events.
  - **Linear (optional):** with `LINEAR_API_KEY` and `LINEAR_TEAM_ID` set, `PATCH /api/tracker` moving a job to `applied` creates exactly one Linear issue. `applications.linear_issue_id` is claimed atomically; on failure the claim is released and the stage change still saves.
  - **Linear status (JOB-11):** `GET /api/integrations/linear` returns `{configured, team_key, issues[]}` (up to 20 applications with a stored identifier such as `JOB-42`, newest first) for the Settings card. It never returns the API key or team UUID.
  - **Replies needing an answer:** a synced thread has `needs_reply` when its last message is in the inbox, is not from you, is not automated (`Auto-Submitted`, `Precedence: bulk|list|junk`, `no-reply`/`notifications`/`mailer-daemon`-style senders), and no later message in Sent references it.
  - The API uses the DB's stage names (`shortlisted/recruiter/interviewing/closed`); `web/src/api/jobs.ts` converts them to and from the UI's names (`saved/screen/interview/archived`).

## Alerts, Web Push and the owner digest (EVO-27a)

- **Three tiers, each optional.** (1) `VALARM`s on the CalDAV events and to-dos, so Apple Calendar and Reminders alert offline (`default_alarms`, `CALDAV_ALARM_*`). (2) Web Push to the installed PWA: `integrations/web_push.rs` (VAPID and `aes128gcm` via `sad-web-push`, sent with the scanner's guarded `Http::post`), `alerts.rs` (preferences in `settings.alert_preferences`, quiet hours, `dispatch_due`), `routes/alerts.rs` and `web/public/sw.js`. (3) A once-a-day plain-text digest to the owner (`integrations/smtp.rs`, `digest.rs`).
- **Schedule.** `dispatch_due` runs every 5 minutes and after each mail sync and hourly scoring; it claims `('web_push', key)` in `alert_deliveries` before sending (keys `reply:`, `interview:`, `followup:`, `highfit:`). The digest checks once a minute from `SMTP_DIGEST_UTC`, claims `digest:YYYY-MM-DD`, retries at most 3 times a day, and records a `digest_send` run.
- **Routes.** `GET /api/alerts/status`, `PUT /api/alerts/preferences`, `POST /api/alerts/push/subscribe`, `DELETE /api/alerts/push/subscriptions/{id}`, `POST /api/alerts/push/test`, `POST /api/alerts/digest/test`; `GET /api/mail/status`, `POST /api/sync/mail`, `GET /api/mail-threads/unlinked`, `PUT /api/mail-threads/{id}/application`.
- **Schema (`0015_imap_and_alerting.sql`).** `gmail_threads` becomes `mail_threads` (old rows keep `provider = 'gmail_legacy'`), `email_drafts` gains IMAP columns, `sync_runs` allows `mail_sync` and `digest_send`, and `push_subscriptions` and `alert_deliveries` are new. Take a backup before deploying it.
- **Not built yet.** Job-alert mail into discovery suggestions waits on EVO-18 PR 6 and 7 (A3 in the EVO-27 plan).

## Job Workspace & Live Docs Studio (JOB-14 / EVO-25)

Migration `0013_live_docs_editor.sql` adds `edited_resume_md`, `edited_cover_letter_md`, and `updated_at` to `tailor_runs`, plus `project_doc_digests` for SHA-256-keyed local project doc digests.

| Area | Routes |
| --- | --- |
| Jobs list | `GET /api/jobs` (`search` covers title, company and location; `archived_only`), `POST /api/jobs` (quick add with location and description; reports duplicates), `POST /api/jobs/bulk` (archive, unarchive, stage or tag; up to 100 jobs; per-job failures; no bulk delete), `/api/saved-views` |
| One job | `PATCH` / `DELETE /api/jobs/{id}` (delete needs `confirm=true`), `PUT .../archive`, `GET .../annotations`, `.../notes`, `.../tags`, `POST /api/ai/score/{job_id}` |
| Contacts and activity | contacts and job links, `GET /api/jobs/{id}/activity` (one timeline of activities, job events, calendar events and mail threads), `DELETE /api/calendar-events/{id}`, `GET /api/mail-threads/unlinked` |
| Resume and letter | `POST /api/jobs/{id}/tailor` (`instructions`), `POST /api/jobs/{id}/versions` (manual/duplicated/seeded), `GET /api/jobs/{id}/tailor/runs`, `GET`/`PATCH`/`DELETE /api/jobs/{id}/tailor/{run_id}`, `/api/tailor/preferences` |
| Triage | `POST /api/triage/batch` returns per-job failures; `restore` undoes a verdict |
| Rules | `GET /api/rules`, `PUT /api/rules/targeting` and `/skills`, YAML import preview and apply, revisions, restore, revert, YAML copy, rescore impact |
| Profile docs | `GET /api/profile/docs`, `GET`/`PUT /api/profile/docs/{key}`, `DELETE /api/profile/docs/{key}/legacy`, `POST /api/profile/projects`, `DELETE /api/profile/projects/{slug}`, `POST /api/profile/projects/{slug}/digest` |
| Sources | scan one or all, edit, delete (jobs are kept), `POST /api/sources/filtered/{id}/add`, `/api/search-presets` |
| Today | `GET /api/today?dayEnd=`, `GET /api/momentum`, `PUT /api/goals/weekly-applications`, `POST /api/jobs/{id}/follow-up/done` |
| Files and status | `GET /api/files`, `GET /api/profile/status` |

- **Jobs:** the web loads every job and filters and sorts in the browser. Search, filters, sort and layout live in the URL; a saved view is that object. Bulk changes run each job through the single-job path, so job events and Linear issues match. The board drags by a card's handle (pointer events) and every card also has a stage menu. Archived jobs are left out of the list, tracker, stats, Today, scoring and rescoring.
- **Edits and identity:** scans never overwrite edited fields. A scanned job keeps its `canonical_key` when its URL is edited, so the old posting is not added again; a manual job's key follows the new URL.
- **Triage:** a card deck or a list. A single verdict is held 3.5 s and flushed when the page is hidden; undo covers the last 20. `restore` sends a never-scored job back to scoring and removes a pipeline entry only if the Save created it and nothing happened since. Skip on a job the AI had skipped records an event, which makes the verdict yours.
- **Tailoring versions & live editing (EVO-25):** every AI run and manual version (`provider = 'manual'`) is persisted immediately in SQLite `tailor_runs`. The original AI-generated `resume_md` and `cover_letter_md` remain immutable, while interactive Lexical / Markdown edits write to `edited_resume_md`, `edited_cover_letter_md`, and `updated_at`, supporting per-document **Revert to AI draft** and zero-dependency `@media print` PDF export via `#print-root`. Grounding flags remain visible in `ReviewCard` without blocking edits or printing.
- **Rules:** rules saved in the app replace the whole of one YAML file; the last 30 versions are kept. Import reads a file once, previews what it would lose or change, and is all or nothing. Aliases, duplicate keys, multiple documents, deep nesting and files over 256 KB are refused. A set `location_policy` is passed to the scanner.
- **Profile & project docs (EVO-25):** `crates/api/src/profile/store.rs` reads and atomically writes `identity.md`, `experience.md`, `psych-and-vibe.md`, and `projects/<slug>.md` inside `{DATA_DIR}/profile` with symlink rejection, YAML frontmatter preservation, and SHA-256 optimistic concurrency (`409 DOC_CONFLICT`), while surfacing any pre-EVO-25 SQLite `profile_docs` override for user promotion or dismissal.
- **Sources:** each scan entry carries a `ref`, echoed as `sourceRef`, so two sources with one company name stay separate. A failed scanner request marks the run and its sources failed. The Ashby embedded board is opt-in per source (`options_json`). Saved searches only open X, Google or LinkedIn in the browser.
- **Today and momentum:** the server returns instants and the browser groups them into days and Monday-start weeks in its own time zone. Done and snooze update `caldav_todos` and sync `VTODO` completion/due dates with Apple Reminders via RustiCal. The funnel counts jobs that reached a step or a later one; a job counts once toward the weekly goal, when first applied; the streak counts consecutive days with a verdict, stage change, finished follow-up or logged activity. `job_events.kind` is `triage`, `stage` or `followup`.
- **Appearance and phone:** theme, accent and density are stored per device. Safe areas are respected, icons are generated by `node e2e/make-icons.mjs`, and `/sw.js` handles Web Push only (no offline fetch caching).
- **Posting guard:** scanner ingest stores guard flags for flagged postings in `jobs.guard_flags_json`, shown on the Fit tab. Pasted and per-job fetched text is sanitized but stores no flags.

## Deployment & Local CI/CD (JOB-7 / EVO-30)

- **Host:** the M2 Mac mini runs compose project `career-os` on **OrbStack** (`restart: unless-stopped`; OrbStack starts at login with a 3 GB memory cap). OrbStack replaced Docker Desktop on 2026-11-30 because its VM returns memory when idle (~0.8 GB vs ~2.4 GB), leaving room for local models. `app` and `scanner` images are built locally by `scripts/deploy.sh` (`pull_policy: never`; the `ghcr.io/yaaf-some/career-os-*:latest` names in `docker-compose.yml` are local tags and nothing is published to or pulled from GHCR). Ollama runs under launchd.
- **Local CI (`scripts/ci-local.sh`, `scripts/ci-watch.sh`, `scripts/merge-pr.sh`, `scripts/queue.sh`):**
  - `scripts/ci-local.sh --pr N` checks out PR head commits inside the dedicated `~/Code/career-os-ci` worktree, selects checks by changed paths (`security`, `scripts`, `rust`, `web`, `scanner`, `ai-bridge`, `docker-app`, `docker-scanner`, `docker-thirdparty`), pins Node 26, shares the CI lock (`scripts/lib/ci-lock.sh`) with `scripts/queue.sh` and `scripts/deploy.sh`, runs `nice -n 15` (`CARGO_BUILD_JOBS=2`), writes logs to `~/Library/Logs/career-os-ci/`, and posts `local-ci/gate`.
  - `deploy/launchd/com.career-os.ci.plist.example` runs `scripts/ci-watch.sh` every 2 minutes for non-fork, non-draft owner PRs, gating unverified heads and squash-merging green PRs carrying the `automerge` label through `scripts/merge-pr.sh --automerge`. Manual and Dependabot merges run `scripts/ci-local.sh --pr N` and `scripts/merge-pr.sh N` (`--match-head-commit`).
- **Local Deploy (`scripts/deploy.sh`):** runs from the clean `main` checkout, re-execs itself if fast-forwarding updates `scripts/deploy.sh` or `scripts/lib/*.sh`, acquires the CI lock, takes a backup via `scripts/backup-db.sh`, tags current images as `<project>-<svc>:rollback` and `:rollback-pre-<slug>`, builds `app` and `scanner` locally on OrbStack, recreates services (`up -d --no-deps --force-recreate`), verifies container image IDs match the built image and probes `/readyz` + scanner health, and rolls back automatically on failure.
- **Access:** `tailscale serve` maps `https://<host>.<tailnet>.ts.net:8080` to `127.0.0.1:8080`. Requests need `AUTH_USER_HEADER` (default `Tailscale-User-Login`) to match `ALLOWED_AUTH_USER` (older `ALLOWED_TAILSCALE_USER`). Missing header gets 401; any other login gets 403.
- **Backups:** `scripts/backup-db.sh`, run nightly by launchd (`com.career-os.backup`), streams a `VACUUM INTO` snapshot out of the distroless container (`career-os-api --backup-stdout`), checks `PRAGMA integrity_check`, and keeps 14 days in `~/Backups/career-os/` (mode 700).
- **Continuous backups (EVO-6):** the `litestream` sidecar (UID 65532, read-only root, no ports) shares the `career_os_db` volume and replicates `career-os.db` (`deploy/litestream/litestream.yml`) to the `career-os-litestream` bucket of a single-node `garage` service (own `garage_meta`/`garage_data` volumes, S3 only on the compose network). History: 14 days, one snapshot a day. The app does not depend on either service; with Garage down, the app keeps working and Litestream catches up later. Both containers share the OrbStack Linux kernel, so SQLite locks and `-shm` work across them; Litestream runs PASSIVE checkpoints and the app never forces one. Garage shares the VM disk with the live data, so it is not an offsite copy: nightly snapshots on the macOS disk cover losing the VM, and `${DATA_DIR}/secrets.key` (or `SECRETS_KEY`) is needed to decrypt sealed settings.
  - **Set-up:** put `GARAGE_RPC_SECRET`, `LITESTREAM_ACCESS_KEY_ID` and `LITESTREAM_SECRET_ACCESS_KEY` in `.env` (commands in `.env.example`), `docker compose -p career-os up -d garage`, `scripts/garage-init.sh` (layout, bucket, key; safe to repeat), then `docker compose -p career-os up -d`.
  - **Drill:** `scripts/restore-drill.sh` (weekly via `com.career-os.restore-drill`, Sundays 04:30) forces a sync for each database from `--list-dbs --paths`, checks Garage holds its newest transaction, restores it into a scratch directory with a one-off Litestream container that never mounts the live volume, and runs `PRAGMA integrity_check`. A database without a replica fails the drill.
  - **Restore** (all databases or one; add `-timestamp 2026-01-02T03:04:05Z` for a point in time). Take a nightly snapshot first, then:
    1. `docker compose -p career-os stop app litestream`
    2. `docker compose -p career-os run --rm --no-deps -T litestream restore -force [-timestamp ...] -o /var/lib/career-os/<path> /var/lib/career-os/<path>` (`<path>` from `--list-dbs --paths`; `-force` replaces the file and its `-wal`/`-shm`; if the file is gone, give the replica URL `s3://career-os-litestream/<path>?endpoint=http://garage:3900&region=garage&forcePathStyle=true` as the last argument)
    3. `docker compose -p career-os run --rm --no-deps -T litestream reset /var/lib/career-os/<path>` (drops Litestream's stale local state; the next sync writes a fresh snapshot)
    4. `docker compose -p career-os start app litestream`, then run the drill.
- **Job scanning:** `POST /api/sources/scan` and the 3-day schedule send all enabled sources to the scanner sidecar (`SCANNER_URL`, `/scan/ats`). The sidecar applies its provider registry, posting guard and target title, location and experience filters (45-day max age). Only accepted postings are ingested; rejected ones are logged in `filtered_audit` and shown on the Sources page, where one can be added anyway. Without the sidecar, scans return 503 rather than ingest unfiltered postings.
- **Private data & local project digests (JOB-8 / EVO-25):** private candidate data is mounted at `/data` (`DATA_DIR`, read/written under strict allowlist + symlink checks by `crates/api/src/profile/store.rs`, UID `65532:65532`). `crates/api/src/profile/` reads `profile/` (`targeting.yml`, `skills.yml`, `identity.md`, `psych-and-vibe.md`, `experience.md`, `projects/*.md`), strips `tbd` sections from factual claims, forwards `targeting.yml` `scanner_filters` inside `portalsConfig` to `scanner`, attaches SHA-256-matched digests from SQLite `project_doc_digests` (`POST /api/profile/projects/{slug}/digest`, falling back to raw prose when absent or un-digested), and compiles a Triage Scoring Digest (`job-score`) and Deep Analysis Dossier (`job-eval`).
- **Demo data rule (JOB-13):** the web client uses demo data only in a `VITE_DEMO_MODE=true` build. A live app shows the real 4xx/5xx error, and a network failure shows "Cannot reach Career OS".
- **Job descriptions (JOB-13):** after filtering, the sidecar fetches bodies only for accepted postings that a board listed without one (Greenhouse boards over the size cap), then filters again. `POST /fetch/postings` resolves a saved posting URL to a Greenhouse, Lever or Ashby board and id; `POST /sanitize` runs pasted text through the posting guard. The API exposes `POST /api/jobs/{id}/fetch-description`, `PUT /api/jobs/{id}/description` and `POST /api/jobs/backfill-descriptions`. A rescan fills an empty description, or extends one cut at the old 4,000-character cap when the new text starts the same way, so a pasted description is kept (limit now 20,000). When a waiting job gains its first description it returns to scoring. Jobs the AI skipped without a description are only counted unless the backfill request sets `rescore_ai_skipped`.
- **Job workspace (JOB-14):** the web home is Today (`/`, EVO-22); New (`/new`, the review queue) and Saved (`/saved`, every job as a list or the pipeline board) are the other daily screens, and Profile, Sources, AI (`/ai`) and Settings sit in a secondary group (the More sheet on phones). Each job lives at `/jobs/{id}` with Overview, Fit, Activity and Documents tabs. Old addresses (`/today`, `/triage`, `/files`, `/jobs`, `/tracker`, and `/` with Jobs filters) redirect. Code lives in `web/src/features/` (`new/` and `profile/` hold the New and Profile screens). Each API route module registers its own routes and OpenAPI paths. `GET /api/jobs` adds application stage, follow-up date and tags, and leaves out archived jobs unless `include_archived=true`. Triage verdicts and stage changes are recorded in `job_events`. `load_effective_profile` combines on-disk files, `profile_rules` overrides, and SHA-256-matched `project_doc_digests` ([ADR-009](adr/ADR-009-built-in-live-docs-editor.md)).
- **Triage verdicts (JOB-13):** Save (`shortlist`) and Skip. The queue holds every waiting job; the web reads all pages of `GET /api/jobs`.
- **Tailored Resume & Cover Letter drafts (EVO-25):** `POST /api/jobs/{id}/tailor` validates AI availability, job existence, and loaded `DATA_DIR/profile` (`409 PROFILE_NOT_LOADED`) before calling the local model — no Google connection is required. It compiles a strictly factual dossier (excluding `psych-and-vibe.md`, `not_my_lane`, and `tbd` sections), turns it into the fact bank, validates grounding claims against cited facts, and persists the run immediately in SQLite `tailor_runs` for live editing and PDF print export.
- **Profile & Rescore:** `GET /api/profile/status` reports loaded files, `docs_writable` status, and local project docs metadata. `POST /api/ai/rescore` requeues unarchived jobs outside the pipeline that are waiting for review and, only when asked, those the AI skipped. It never requeues a job you skipped. Scoring drops a result if the description changed while the model was reading it.

- **Persistence:** Application state resides in the named Docker volume `career_os_db` (`/var/lib/career-os`) using SQLite WAL mode. Candidate source files live in `${DATA_DIR}` mounted at `/data`.
