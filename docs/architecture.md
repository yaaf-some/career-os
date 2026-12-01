# Architecture

`career-os` uses a split-plane architecture separating the persistent Rust API/UI core, an isolated ATS scanner container, and a local model served by Ollama on the host.

## System Topology

```mermaid
flowchart TB
    User["User Browser / Mobile PWA"] -->|HTTPS Tailnet| Tailscale["tailscale serve\nInjects Tailscale-User-Login"]
    Tailscale -->|127.0.0.1:8080| App["app container (distroless)\ncareer-os-api (Axum) + /app/static (React 19 PWA)"]
    App -->|SQLite WAL, one file per user| DB[("career_os_db volume\n/var/lib/career-os/career-os.db (admin)\ncareer-os-control.db, users/<id>/data.db")]
    App -->|Read-only bind mount| Data["${DATA_DIR}:/data:ro\nCandidate source files"]
    App -->|Internal Docker network\nhttp://scanner:8081| Scanner["scanner container (node:26-alpine)\nsrc/server.mjs"]
    App -->|host.docker.internal:11434\n/api/chat, JSON schema, no tools| Ollama["Host launchd Ollama\n127.0.0.1:11434, local model"]
    App -->|OAuth2 + AES-GCM encrypted tokens| Google["Google Gmail / Calendar APIs"]
```

## Components

| Component | Runtime | Responsibility |
| --- | --- | --- |
| `career-os-api` | Rust (`crates/`), `gcr.io/distroless/cc-debian13:nonroot` (digest-pinned, UID 65532, `--healthcheck` probe, SIGTERM-graceful) | HTTP API, static PWA serving, SQLite WAL state, Tailscale user verification, OAuth token encryption (`TOKEN_ENCRYPTION_KEY`), scanner orchestration and the local AI harness. |
| `web` | React 19 + Vite + TypeScript (`web/`) | Compiled into `/app/static` at image build time; a mobile-first, warm and colorful PWA built on `@base-ui/react` (`coss ui` copy-and-own primitives): Jobs (list and drag board), a workspace per job, triage deck, Today, Files, Sources and Settings, with a command palette, Quick add, light and dark themes and density. Styling uses one semantic token layer in `web/src/index.css` (Warm Paper light, Monochrome dark) exposed as Tailwind utilities; `uiContract.test.ts` and `tokenContrast.test.ts` enforce the UI contract in `AGENTS.md` (EVO-12). |
| `scanner` | Node.js 26 LTS (`scanner/`, `node:26-alpine`) | Internal-only sidecar on port `8081` (no host port binding) handling ATS API polling and HTML job-board fetching. |
| Ollama | Host process (`launchd`, `deploy/launchd/com.career-os.ollama.plist.example`) | Serves the local model on `127.0.0.1:11434`: one call at a time, one model in memory, unloaded after 5 idle minutes. The only AI backend. See [ADR-007](adr/ADR-007-local-only-ai.md). |

## Network & Storage Boundaries

- **Ingress:** Only `127.0.0.1:8080` is published on the host. Remote access is mediated exclusively by `tailscale serve`.
- **Internal network:** `scanner` is reachable only on the Compose bridge network (`http://scanner:8081`). So are `garage` (S3 on `3900`) and `litestream` (no ports), the backup services (EVO-6).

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

## Household Users (JOB-15)

See [ADR-005](adr/ADR-005-household-users.md).

- **Storage:** the `career_os_db` volume holds `career-os-control.db` (users and pending Google sign-ins), the admin's `career-os.db` (`DATABASE_URL`), and `users/<id>/data.db` plus an empty `users/<id>/profile` folder for each other user. The admin's profile folder stays `CAREER_OS_DATA_DIR` (`/data:ro`).
- **Request path:** `tailscale serve` → security headers (`middleware/security_headers.rs`, outermost, so refusals and the SPA fallback carry them; EVO-16) → login middleware (`middleware/auth.rs`, reads the login from `AUTH_USER_HEADER`, default `Tailscale-User-Login`) → the caller's `UserCtx` (their pool, profile folder, settings and Drive folders, built and cached by `users::Registry`) → handlers through `UserState`. Only `/healthz`, `/readyz`, the Google connect URL and the Google callback see the base state.
- **Probes (EVO-3):** `/healthz` is liveness (a read, always `200`; the Docker `--healthcheck` uses it). `/readyz` takes a write lock on the admin and control databases (`BEGIN IMMEDIATE` then `ROLLBACK`, 250 ms lock wait, 1 s cap) and returns `200` or `503` with booleans only. A busy database counts as ready; a full disk is not detected. Neither needs a login.
- **Statuses:** unknown login `403 NOT_A_USER`; `disabled` `403 USER_DISABLED` (both may still load the static app, which shows the not-set-up page); `invited` users reach only `/api/me`, `/api/auth/google/*`, `/api/onboarding*`, the routes the wizard reuses (`/api/settings/drive-folders`, `/api/rules*`, `/api/sources*`, `/api/search-presets*`, `/api/profile/docs*`, `/api/outside-writes`) and the static app (`409 ONBOARDING_REQUIRED` elsewhere); `/api/household/*` is admin-only (`403 ADMIN_ONLY`).
- **Routes:** `GET /api/me` returns login, display name, role, status and whether Google is connected.
- **Household (PR C, `routes/household.rs`):** `GET`/`POST /api/household/users` list and add people (added as `invited` with an empty database); `POST /api/household/users/{id}/disable` and `/enable` (enable returns them to `active` if they finished onboarding, else `invited`). The admin can't be disabled. No delete: the database file stays until the admin removes it by hand. Web: Settings → Household (`web/src/features/settings/household/`), with the outside steps for each invited person.
- **Onboarding (PR C, `routes/onboarding.rs`):** `GET /api/onboarding` (progress and Docs left today); `POST /api/onboarding/folder` makes one "Career OS" Drive folder through `drive.file` and saves it as the output folder (`409 FOLDER_ALREADY_SET` after that); `POST /api/onboarding/profile-templates` writes heading-only profile files (never overwriting) and returns the keys, which the web then turns into Docs with `POST /api/profile/docs/move` after a confirm, counted against the daily Docs limit; `POST /api/onboarding/finish` needs Google connected and makes the user `active`. These refuse the admin. Web: `AccessGate` (`web/src/features/onboarding/`) uses `/api/me` to choose the not-set-up page, the wizard or the app.
- **Outside writes (PR B):** `crates/api/src/outside_writes.rs` reserves, limits and records Docs, Gmail drafts, Calendar events and Linear issues (`outside_writes` table, migration `0009`). `GET /api/outside-writes?limit=50` returns recent rows and `used`/`limit` per kind; Settings shows them. `GET`/`PUT /api/settings/drive-folders` read and save the caller's Drive folders.
- **Google write guard (JOB-16):** `middleware/confirm.rs` (`Confirm` extractor; handlers call `require()` before the Google step), then `outside_writes::ensure_google_writes`, `require_output_folder`, and `reserve_keyed`, which checks the repeat key, then the hourly Doc cap, then the daily limit. Migration `0010` adds `outside_writes.idempotency_key`. `DriveClient` creates take a required folder and `AppTags`. `middleware/csrf.rs` also refuses any write without `X-CareerOS-Client` (EVO-2; tests use `test_client()`). `GET /api/settings/drive-folders` returns `output_folder_name`, looked up in Drive and cached in `settings`, so dialogs can name the folder. New error codes: `428 CONFIRM_REQUIRED`, `403 GOOGLE_WRITES_DISABLED`, `409 OUTPUT_FOLDER_REQUIRED`, `409 ALREADY_WRITTEN`.
- **Drive folders:** each user's `drive_output_folder_id` and `drive_projects_folder_id` settings. For the admin, `GOOGLE_DRIVE_*_FOLDER_ID` apply when unset. An output folder equal to the projects folder is ignored (and refused at start-up for the env values).
- **Scheduler:** each job runs once per active user, one at a time. Google sync skips users without a Google connection.
- **Backups:** `career-os-api --list-dbs` prints `<id>\t<control|admin|user>`; `--list-dbs --paths` adds a third column, the file's path inside the data volume (`career-os.db`, `career-os-control.db`, `users/<id>/data.db`; EVO-6). `--backup-stdout --db <id>` streams one database. `scripts/backup-db.sh` keeps the admin's file name (`career-os-<stamp>.db`) and adds `-control.db` and `-user-<id>.db`. The app creates `users/` at start-up so Litestream can watch it.
## Google Sync & Linking (JOB-6)

- **Schedule:** the API syncs Gmail (inbox threads matching interview/application/recruiter) and upcoming Calendar events every `GOOGLE_SYNC_INTERVAL_HOURS` (default 12, so twice daily). Settings → **Sync now** (`POST /api/sync/google`) runs one immediately. A shared lock prevents two syncs from overlapping (409 `SYNC_IN_PROGRESS`), and each run is recorded in `sync_runs`.
- **Linking** (`crates/api/src/sync/link.rs`, no AI): after each sync, a thread is linked to an application when either:
  - the company name appears in the subject; or
  - the sender is the company's own domain, the job board's domain or a known ATS, **and** the company is named in the snippet.

  An event is linked when its title names the company. Event times are stored as UTC; events that Google no longer returns (deleted or cancelled) are pruned within the window the sync listed. When several applications match, the most recently updated wins. Manual links (`PUT /api/gmail-threads/{id}/application`, `link_source='manual'`) are never overwritten.
- **Read surfaces:**
  - `GET /api/today` (see Job Workspace below).
  - `GET /api/tracker` and `PATCH /api/tracker`.
  - `GET /api/jobs/{id}` now includes `gmail_threads`, `calendar_events` and `email_draft`.
  - **Writes:** `POST /api/jobs/{id}/email-draft` saves the draft locally and, when confirmed, to Gmail Drafts (never sent, [ADR-003](adr/ADR-003-gmail-drafts-never-send.md)). `POST /api/jobs/{id}/calendar-reminder` creates a 30-minute Calendar event linked to the application. A reminder has a kind, and only `followup` moves the follow-up date. Without Google, both return 409 `GOOGLE_NOT_CONNECTED`; after a revoked or expired grant, they return 409 `GOOGLE_RECONNECT_REQUIRED`.
  - **Linear (optional):** with `LINEAR_API_KEY` and `LINEAR_TEAM_ID` set, `PATCH /api/tracker` moving a job to `applied` creates exactly one Linear issue. `applications.linear_issue_id` is claimed atomically; on failure the claim is released and the stage change still saves.
  - **Linear status (JOB-11):** `GET /api/integrations/linear` returns `{configured, team_key, issues[]}` (up to 20 applications with a stored identifier such as `JOB-42`, newest first) for the Settings card. It never returns the API key or team UUID.
  - **Replies needing an answer (JOB-11):** a synced thread has `needs_reply` when its last message is in `INBOX`, not `SENT`, and not automated: `no-reply`/`do-not-reply`/`notifications`/`mailer-daemon`/`postmaster` senders and Gmail's Promotions/Social/Forums categories are excluded. `CATEGORY_UPDATES` stays eligible because recruiter replies sent through an ATS often land there.
  - The API uses the DB's stage names (`shortlisted/recruiter/interviewing/closed`); `web/src/api/jobs.ts` converts them to and from the UI's names (`saved/screen/interview/archived`).

## Job Workspace (JOB-14)

No unit added a migration after `0008_job_workspace.sql`.

| Area | Routes |
| --- | --- |
| Jobs list | `GET /api/jobs` (`search` covers title, company and location; `archived_only`), `POST /api/jobs` (quick add with location and description; reports duplicates), `POST /api/jobs/bulk` (archive, unarchive, stage or tag; up to 100 jobs; per-job failures; no bulk delete), `/api/saved-views` |
| One job | `PATCH` / `DELETE /api/jobs/{id}` (delete needs `confirm=true`), `PUT .../archive`, `GET .../annotations`, `.../notes`, `.../tags`, `POST /api/ai/score/{job_id}` |
| Contacts and activity | contacts and job links, `GET /api/jobs/{id}/activity` (one timeline of activities, job events, calendar events and Gmail threads), `GET /api/gmail-threads/unlinked` |
| Resume and letter | `POST /api/jobs/{id}/tailor` (`instructions`), `.../tailor/runs` and `/{run_id}`, `POST .../tailor/runs/{run_id}/export` (a flagged version), `/api/tailor/preferences` |
| Triage | `POST /api/triage/batch` returns per-job failures; `restore` undoes a verdict |
| Rules | `GET /api/rules`, `PUT /api/rules/targeting` and `/skills`, YAML import preview and apply, revisions, restore, revert, YAML copy, rescore impact |
| Profile docs | `GET /api/profile/docs`, `POST .../move`, `.../sync`, `.../unlink`, `PUT .../status` |
| Sources | scan one or all, edit, delete (jobs are kept), `POST /api/sources/filtered/{id}/add`, `/api/search-presets` |
| Today | `GET /api/today?dayEnd=`, `GET /api/momentum`, `PUT /api/goals/weekly-applications`, `POST /api/jobs/{id}/follow-up/done` |
| Files and connections | `GET /api/files`, `GET /api/auth/google/account`, `GET /api/commute/status` |

- **Jobs:** the web loads every job and filters and sorts in the browser. Search, filters, sort and layout live in the URL; a saved view is that object. Bulk changes run each job through the single-job path, so job events and Linear issues match. The board drags by a card's handle (pointer events) and every card also has a stage menu. Archived jobs are left out of the list, tracker, stats, Today, scoring and rescoring.
- **Edits and identity:** scans never overwrite edited fields. A scanned job keeps its `canonical_key` when its URL is edited, so the old posting is not added again; a manual job's key follows the new URL.
- **Triage:** a card deck or a list. A single verdict is held 3.5 s and flushed when the page is hidden; undo covers the last 20. `restore` sends a never-scored job back to scoring and removes a pipeline entry only if the Save created it and nothing happened since. Skip on a job the AI had skipped records an event, which makes the verdict yours.
- **Tailoring versions:** every run is a kept version with its instructions, text, cited facts and any grounding flags. A flagged version has no Docs until it is exported. Existing Docs are never updated or deleted; later versions add `(vN)` to the file name. Generation runs in its own task, so a locked phone does not stop it. A partial failure returns 409 `TAILOR_INCOMPLETE` and names Docs to remove.
- **Rules:** rules saved in the app replace the whole of one YAML file; the last 30 versions are kept. Import reads a file once, previews what it would lose or change, and is all or nothing. Aliases, duplicate keys, multiple documents, deep nesting and files over 256 KB are refused. A set `location_policy` is passed to the scanner.
- **Profile docs:** **Move to Google Docs** creates a Doc from a profile file; linked Docs sync with the Google sync or on request. A new export replaces the last good copy only if it passes checks. Project-folder sync is paginated and removes documents that left the folder.
- **Sources:** each scan entry carries a `ref`, echoed as `sourceRef`, so two sources with one company name stay separate. A failed scanner request marks the run and its sources failed. The Ashby embedded board is opt-in per source (`options_json`). Saved searches only open X, Google or LinkedIn in the browser.
- **Today and momentum:** the server returns instants and the browser groups them into days and Monday-start weeks in its own time zone. Done and snooze never change Google Calendar. The funnel counts jobs that reached a step or a later one; a job counts once toward the weekly goal, when first applied; the streak counts consecutive days with a verdict, stage change, finished follow-up or logged activity. `job_events.kind` is `triage`, `stage` or `followup`.
- **Appearance and phone:** theme, accent and density are stored per device. Safe areas are respected, icons are generated by `node e2e/make-icons.mjs`, and there is no service worker. Google sign-in leaves in the same window because iOS blocks windows opened after a request.
- **Posting guard:** scanner ingest stores guard flags for flagged postings in `jobs.guard_flags_json`, shown on the Fit tab. Pasted and per-job fetched text is sanitized but stores no flags.

## Deployment (JOB-7)

- **Host:** the M2 Mac mini runs compose project `career-os` from the GHCR `latest` images (`restart: unless-stopped`; OrbStack starts at login, with a 3 GB memory cap). OrbStack replaced Docker Desktop on 2026-11-30 because its VM returns memory when idle: about 0.8 GB, against 2.4 GB for Docker Desktop, which leaves room for local models. `compose` and `buildx` come from OrbStack, linked into `~/.docker/cli-plugins/`. Ollama runs under launchd.
- **Access:** `tailscale serve` maps `https://<host>.<tailnet>.ts.net:8080` to `127.0.0.1:8080`. Requests need the login header (`AUTH_USER_HEADER`, default `Tailscale-User-Login`) to name a user in the control database; the admin comes from `ALLOWED_AUTH_USER` (or the older `ALLOWED_TAILSCALE_USER`). No header gets 401, an unknown user 403.
- **Backups:** `scripts/backup-db.sh`, run nightly by launchd (`com.career-os.backup`), streams a `VACUUM INTO` snapshot out of the distroless container (`career-os-api --backup-stdout`), checks `PRAGMA integrity_check`, and keeps 14 days in `~/Backups/career-os/` (mode 700).
- **Continuous backups (EVO-6):** the `litestream` sidecar (UID 65532, read-only root, no ports) shares the `career_os_db` volume and replicates every database to the `career-os-litestream` bucket of a single-node `garage` service (own `garage_meta`/`garage_data` volumes, S3 only on the compose network). `deploy/litestream/litestream.yml` names the admin and control files and watches `users/` for `data.db`, so a new household user is replicated within a second of the invite, without a restart. History: 14 days, one snapshot a day. The app does not depend on either service; with Garage down, the app keeps working and Litestream catches up later. Both containers see one Linux kernel (the Docker Desktop VM), so SQLite locks and the `-shm` map work across them; Litestream runs PASSIVE checkpoints and the app never forces one. Garage shares the VM disk with the live data, so it is not an offsite copy: the nightly snapshots on the macOS disk cover losing the VM.
  - **Set-up:** put `GARAGE_RPC_SECRET`, `LITESTREAM_ACCESS_KEY_ID` and `LITESTREAM_SECRET_ACCESS_KEY` in `.env` (commands in `.env.example`), `docker compose -p career-os up -d garage`, `scripts/garage-init.sh` (layout, bucket, key; safe to repeat), then `docker compose -p career-os up -d`.
  - **Drill:** `scripts/restore-drill.sh` (weekly via `com.career-os.restore-drill`, Sundays 04:30) forces a sync for each database from `--list-dbs --paths`, checks Garage holds its newest transaction, restores it into a scratch directory with a one-off Litestream container that never mounts the live volume, and runs `PRAGMA integrity_check`. A database without a replica fails the drill.
  - **Restore** (all databases or one; add `-timestamp 2026-01-02T03:04:05Z` for a point in time). Take a nightly snapshot first, then:
    1. `docker compose -p career-os stop app litestream`
    2. `docker compose -p career-os run --rm --no-deps -T litestream restore -force [-timestamp ...] -o /var/lib/career-os/<path> /var/lib/career-os/<path>` (`<path>` from `--list-dbs --paths`; `-force` replaces the file and its `-wal`/`-shm`; if the file is gone, give the replica URL `s3://career-os-litestream/<path>?endpoint=http://garage:3900&region=garage&forcePathStyle=true` as the last argument)
    3. `docker compose -p career-os run --rm --no-deps -T litestream reset /var/lib/career-os/<path>` (drops Litestream's stale local state; the next sync writes a fresh snapshot)
    4. `docker compose -p career-os start app litestream`, then run the drill.
- **Job scanning:** `POST /api/sources/scan` and the 3-day schedule send all enabled sources to the scanner sidecar (`SCANNER_URL`, `/scan/ats`). The sidecar applies its provider registry, posting guard and target title, location and experience filters (45-day max age). Only accepted postings are ingested; rejected ones are logged in `filtered_audit` and shown on the Sources page, where one can be added anyway. Without the sidecar, scans return 503 rather than ingest unfiltered postings.
- **Private data & personalized scoring (JOB-8 / JOB-9):** the private career-data repo is cloned outside this repository and mounted read-only at `/data` (`DATA_DIR`, read by `career-os-api` via `CAREER_OS_DATA_DIR`, default `/data`). `crates/api/src/profile/` reads (with `yaml-rust2`) `${CAREER_OS_DATA_DIR}/profile/` (`targeting.yml`, `skills.yml`, `identity.md`, `psych-and-vibe.md`, `experience.md`, `projects/*.md`), strips `tbd` sections from factual claims, forwards `targeting.yml` `scanner_filters` inside `portalsConfig` to `scanner`, and compiles a Triage Scoring Digest (`job-score`: 4-dimension 0–100 breakdown + dealbreaker check) and a Deep Analysis Dossier (`job-eval`).
- **Google Drive Project Reports (`project_docs`):** when `GOOGLE_DRIVE_PROJECTS_FOLDER_ID` is set, `sync_google_workspace` and `POST /api/profile/sync-docs` list Google Docs strictly inside that folder, export new or modified Docs (`modifiedTime` change detection) as Markdown into SQLite `project_docs`, and run a short `doc-digest` call to cache a Project Card in `digest_json` (fed into batch scoring; the cached Markdown, capped, feeds Deep Analysis). If the model is down, the digest waits for a later sync.
- **Google OAuth callback (JOB-11):** `GET /api/auth/google/callback` checks the single-use `state`, stores the encrypted token, and 303-redirects to `/settings?google=connected`, or to `/settings?google=error&reason=<denied|invalid_state|not_configured|exchange_failed>`. Only these fixed codes go in the URL, never error text. Settings shows the result once and removes the parameters with `history.replaceState`.
- **Commute preferences (JOB-11):** Settings saves `home_location_area` (non-empty, ≤ 120 chars) and `travel_mode` (`drive`/`transit`) through `PUT /api/settings/{key}`. The API validates both and uses them ahead of `HOME_LOCATION_AREA` and the default travel mode.
- **Demo data rule (JOB-13):** the web client uses demo data only in a `VITE_DEMO_MODE=true` build. A live app shows the real 4xx/5xx error, and a network failure shows "Cannot reach Career OS".
- **Job descriptions (JOB-13):** after filtering, the sidecar fetches bodies only for accepted postings that a board listed without one (Greenhouse boards over the size cap), then filters again. `POST /fetch/postings` resolves a saved posting URL to a Greenhouse, Lever or Ashby board and id; `POST /sanitize` runs pasted text through the posting guard. The API exposes `POST /api/jobs/{id}/fetch-description`, `PUT /api/jobs/{id}/description` and `POST /api/jobs/backfill-descriptions`. A rescan fills an empty description, or extends one cut at the old 4,000-character cap when the new text starts the same way, so a pasted description is kept (limit now 20,000). When a waiting job gains its first description it returns to scoring. Jobs the AI skipped without a description are only counted unless the backfill request sets `rescore_ai_skipped`.
- **Job workspace (JOB-14):** the web home is Today (`/`, EVO-22); New (`/new`, the review queue) and Saved (`/saved`, every job as a list or the pipeline board) are the other daily screens, and Profile, Sources, AI (`/ai`) and Settings sit in a secondary group (the More sheet on phones). Each job lives at `/jobs/{id}` with Overview, Fit, Activity and Documents tabs. Old addresses (`/today`, `/triage`, `/files`, `/jobs`, `/tracker`, and `/` with Jobs filters) redirect. Code lives in `web/src/features/` (`new/` and `profile/` hold the New and Profile screens). Each API route module registers its own routes and OpenAPI paths. `GET /api/jobs` adds application stage, follow-up date and tags, and leaves out archived jobs unless `include_archived=true`. Triage verdicts and stage changes are recorded in `job_events`. The profile is read through `load_effective_profile`, which layers app rules and then linked Google Docs over the `DATA_DIR` files (ADR-004).
- **Triage verdicts (JOB-13):** Save (`shortlist`) and Skip. The queue holds every waiting job; the web reads all pages of `GET /api/jobs`.
- **Tailored Resume & Cover Letter Google Docs (JOB-12):** `POST /api/jobs/{id}/tailor` validates AI availability, job existence, loaded `DATA_DIR/profile` (`409 PROFILE_NOT_LOADED`), and Google auth (`409 GOOGLE_NOT_CONNECTED` / `GOOGLE_RECONNECT_REQUIRED`) before calling the local model. It compiles a strictly factual dossier (excluding `psych-and-vibe.md`, `not_my_lane`, and `tbd` sections), turns it into the fact bank, and renders the model's cited items as HTML-escaped Markdown. If the grounding check passes, it uploads both Docs via `drive.file` into the caller's output folder; if not, it saves the version with its flags and creates nothing. Links and the cited facts are kept in `drive_artifacts` and `tailor_runs` for `GET /api/jobs/{id}`.
- **Profile & Rescore:** `GET /api/profile/status` reports loaded files and synced `project_docs` metadata. `POST /api/ai/rescore` requeues unarchived jobs outside the pipeline that are waiting for review and, only when asked, those the AI skipped. It never requeues a job you skipped. Scoring drops a result if the description changed while the model was reading it.

- **Persistence:** Application state resides in the named Docker volume `career_os_db` (`/var/lib/career-os`) using SQLite WAL mode. Candidate source files are mounted read-only at `/data`.
