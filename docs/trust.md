# Trust & Security Model

`career-os` operates under three strict trust boundaries: network/identity isolation, secret & PII separation, and untrusted external content handling.

## 1. Network & Identity Boundary

- **Tailscale identity enforcement:** `career-os-api` binds only to loopback on the host (`127.0.0.1:8080`) and expects `tailscale serve` in front of it. Every request except `/healthz` must carry a Tailscale login listed in the control database's `users` table (JOB-15, [ADR-005](adr/ADR-005-household-users.md)).
- **Fail closed (JOB-15):** the app refuses to start without `ALLOWED_TAILSCALE_USER`, with a placeholder login (`you@example.com`, `*.example.ts.net`, `your-…`), with `CAREER_OS_AUTH_OPEN` (no login check, e2e/dev only) or `CAREER_OS_TEST_LOGINS` on a non-loopback bind, or with the output Drive folder equal to the projects folder. The first start records the admin; a different `ALLOWED_TAILSCALE_USER` later is refused, so editing the env can't hand over the data.
- **Household users (JOB-15):** each user's data is a separate SQLite file; a request only ever gets the caller's database, profile folder and settings. Unknown logins get `403 NOT_A_USER`, disabled users `403 USER_DISABLED`, invited users only onboarding (`409 ONBOARDING_REQUIRED`), and only the admin reaches `/api/household/*`. Personal env values (Drive folders, home location, profile summary, Linear) apply to the admin only.
- **Google sign-in per user (JOB-15):** tokens live in each user's own database. The OAuth `state` is stored with the user who asked for the connect URL (single use, 10 minutes), and the callback saves the token to that user, never to whoever's browser lands on it. Disconnect removes only the caller's token.
- **Same-machine trust (accepted risk):** any process on the host can reach `127.0.0.1:8080` and send any `Tailscale-User-Login`. The host is the owner's machine. Whether `tailscale serve` replaces a forged header from a tailnet device is checked on deploy and recorded here.
- **Sidecar isolation:** `scanner` exposes port `8081` only on the internal Docker network (`expose`, never `ports`), preventing direct external access.
- **Bridge authentication:** `ai-bridge` listens on `127.0.0.1:8787` on the host and rejects requests lacking a valid `Authorization: Bearer <AI_BRIDGE_TOKEN>` header (constant-time compare). It refuses to start if the token is missing, shorter than 32 characters, or a placeholder. Only `/healthz` is unauthenticated, and it reports booleans only (no paths, no CLI output).
- **Bridge errors don't impersonate user auth:** a bridge 401/400 reaches the browser as a 502, never as a 401.

## 2. Secret & PII Hygiene

- **Public repo rule:** Zero PII (real emails, phone numbers, physical addresses, personal domains) and zero credentials may be committed to git.
- **Automated scanning:** `.gitleaks.toml` and the `security` CI job scan commits for leaked tokens and secrets while allowlisting explicit documented placeholders (`.env.example`, `deploy/launchd/*.plist.example`).
- **Encrypted OAuth storage:** Google OAuth tokens are encrypted at rest in SQLite using `TOKEN_ENCRYPTION_KEY` (32-byte base64 key) rather than stored in plaintext.
- **Backups:** nightly SQLite snapshots in `~/Backups/career-os/` (directory 0700, files 0600) contain the job pipeline and the encrypted Google tokens: one file for the control database and one per household user (JOB-15). The tokens can't be read without `TOKEN_ENCRYPTION_KEY`, which stays only in `.env`, not in backups.
- **Google scopes:** `gmail.readonly`, `gmail.compose`, `drive.file`, `drive.readonly`, `calendar.events` and `userinfo.email`. Gmail is **drafts only**: the API creates and updates drafts and never sends; you send from Gmail ([ADR-003](adr/ADR-003-gmail-drafts-never-send.md)). In code, Docs are read only by listing and exporting the configured `GOOGLE_DRIVE_PROJECTS_FOLDER_ID` folder, and by looking up and exporting the profile Docs the app created, by their stored ids (never scanning arbitrary Drive files). `drive.file` is used to create tailored Resume and Cover Letter Google Docs (into optional `GOOGLE_DRIVE_OUTPUT_FOLDER_ID` or My Drive root; `GOOGLE_DRIVE_PROJECTS_FOLDER_ID` stays strictly read-only). Calendar reminders are created only when you click **Add Calendar Reminder**.
- **Linear:** when configured, only the role title, company and posting URL are sent to Linear (one issue per application marked applied). No email text or candidate data is sent.

## 3. Untrusted External Content & Source-of-Truth

- **Data, never instructions:** Job descriptions, company career pages, ATS payloads, and inbound recruiter emails fetched by `scanner` or Gmail sync are untrusted inputs. They may inform scoring and summaries, never trigger shell commands, state mutations outside normal API flows, or override system instructions.
- **Posting fetches (JOB-13):** a saved posting URL is only parsed for a job board, board name and posting id. The sidecar builds each request to a fixed Greenhouse, Lever or Ashby API host from those parts, so a stored or pasted URL cannot point the server elsewhere. Fetched and pasted descriptions pass through the posting guard before storage.
- **Cross-site writes (JOB-13):** `tailscale serve` adds the identity header to any request from the owner's browser, so the API also refuses non-`GET` requests that the browser marks as coming from another origin (`Sec-Fetch-Site`, else `Origin`). Requests with neither header (curl, scripts on the host) pass.
- **Unreadable profile files fail closed (JOB-13):** a YAML file the parser cannot read in full, or Markdown with unreadable frontmatter (which may say `status: tbd`), is not used, and Settings lists a warning.
- **Synced email and calendar text:** Gmail subjects, senders and snippets, and Calendar titles, are untrusted. They are only compared as plain strings to link them to applications. They are never sent to an AI model, executed, or used to change state other than the link. A wrong auto-link can be corrected by hand, and manual links persist.
- **Zero fabrication:** Generated CVs, cover letters, evaluations, and outreach drafts must derive factual claims exclusively from verified candidate source files in `DATA_DIR` (`/data:ro`), user-authored Google Docs (`project_docs` and linked profile Docs), skills saved in the app, and explicit user input. Profile sections marked `tbd` are stripped before prompt compilation; `psych-and-vibe` (file or linked Doc) informs scoring and deep-evaluation tone only and is excluded from CV/cover-letter tailoring dossiers (`build_tailoring_dossier`).
- **Rendering (JOB-14):** posting text, filtered postings, evaluation reports, generated drafts, profile Docs, email and calendar text are shown as plain text: no raw HTML, no images, no links made from their content. Outside links are offered only for `http(s)` addresses; board links are rebuilt on a fixed list of ATS hosts from a validated board name.
- **Pasted and added postings (JOB-14):** pasted descriptions and **Add anyway** pass through the posting guard. Without a scanner, a quick add that carries a description is refused whole. The Ashby embed opt-in reads one fixed host and refuses redirects.
- **Tailoring instructions (JOB-14):** one-off and standing instructions (2,000 characters each) steer style only. They sit in their own block, outside the untrusted job description, and delimiter names are neutralized in all inserted text. This is a prompt rule, not a proof: generated claims are not checked one by one, so read them against the evidence shown before sending.
- **Rules (JOB-14):** only a form save, a restore or an import you confirm writes `profile_rules`. Saved rules that cannot be read fail closed. Resumes may claim only the `strong_production` and `working_hands_on` skill levels.
- **Profile Docs (JOB-14):** only the confirmed **Move to Google Docs** action creates them. The app never edits or deletes them, and unlinking removes only the link. They go to the output folder or the top of My Drive, never the projects folder. A linked Doc is never also read as a project report; after unlinking, a Doc left in the projects folder is an ordinary report again. A bad export (failed, empty, a web page, trashed) never replaces the last good copy, and a suspicious one is held until you accept it. If the table cannot be read, no profile prose is used. The database and its backups now hold profile text.
- **Contacts (JOB-14):** never sent to Linear or a model. Contact and draft addresses must be a single plain address.
- **Google account (JOB-14):** the connected address is stored, shown to the single signed-in user and added as `authuser` to Google links; it is not logged. Disconnect deletes the saved tokens but does not revoke the grant at Google.

## 4. Host AI CLI Isolation (ADR-002)

The bridge sends untrusted job text to CLIs that normally have tools (shell, file access, web search). It runs them as text-only completion engines:

- **No tools:** claude runs with `--tools ""`, `--strict-mcp-config`, `--setting-sources ""`, `--disable-slash-commands`. agy runs a custom agent with `tools: []` and `excludeDefaultComponents`, a `PreToolUse` hook that denies every tool (including server-side `search_web`), `permissions.deny` for all tool classes, `--sandbox --mode plan`, and a stream watchdog that kills the run on any tool step (`TOOL_USE_BLOCKED`).
- **Prompt never in argv:** the prompt goes on stdin; claude's system prompt goes through a 0600 temp file that is deleted after the run. `ps` shows no prompt text.
- **Minimal environment:** child processes get only `PATH HOME USER LANG TMPDIR` and run in a private 0700 workdir.
- **No conversation history left behind:** agy's saved conversation (`~/.gemini/antigravity-cli/brain/<uuid>`) is deleted after every run; claude runs with `--no-session-persistence`.
- **No mock outside demo:** without a bridge URL + token (and `AI_DEMO_MODE` off), the API returns 503 for AI routes instead of fabricated scores, and the web shows the error instead of demo output.
- **Re-verify after CLI upgrades:** `cargo test -p career-os-ai-bridge --test cli_smoke -- --ignored --nocapture`.

## 5. Repository & CI/CD Governance

- **Protected `main` Ruleset:** Direct pushes, deletions, and force-pushes (`non_fast_forward`) are blocked on `main`. All merges require squash-only linear history and a passing `CI Gate` check.
- **Supply-Chain Hardening:** Every third-party GitHub Action is pinned to an immutable 40-character commit SHA, `actions/checkout` disables credential persistence (`persist-credentials: false`), workflows are audited by `actionlint` + `zizmor`, containers are linted (`hadolint`) and scanned (`Trivy`), and published GHCR images receive SBOMs, SLSA provenance attestations, and keyless Cosign OIDC signatures.
