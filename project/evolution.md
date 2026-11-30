# career-os evolution (EVO): roadmap and decisions

**Status:** The owner recorded these decisions on 2026-11-29 and revised them the same day (local-only AI, a lean scanner, no Playwright). Revised 2026-11-30: discovery (EVO-18) is AI-led, and its source list and rules are narrowed in `project/changes/EVO-18-ai-discovery/`.
**Linear:** team `JOB`, project "career-os evolution". Issue titles start with `EVO-n` (see the ID map at the end).
**Source blueprints:** `docs/specs/01`–`05` (scrubbed in EVO-1). They are background only: where they disagree with this file, this file wins.
**Execution:** parallel Orca workers, one worktree and PR per ticket. Every ticket still needs an approved `project/changes/<id>-<slug>/spec.md` + `plan.md` (AGENTS.md rule 4). Workers run on Sonnet (high effort); any sub-workers they start run on Haiku.

## Decisions

| Area | Decision | What it corrects or overrides in the blueprint |
|---|---|---|
| Scope | Full overhaul (blueprints 01–03 and 05), with no time box. `stator` is out of scope. | 04's "1–2 weekends" |
| Minimalism | Keep code minimal. Challenge any blueprint item that adds code or dependencies without clear value. Write lean code instead of porting line by line.<br>**Libraries (owner, 2026-11-30):** prefer a well-maintained library or a small existing image over hand-written code wherever it genuinely helps: less code to own, better correctness or security, or easier operation. This applies across the whole project (see AGENTS.md rule 6). | — |
| Security posture | Proportionate: the perimeter is the tailnet, with no break-glass paths and no ceremony. | 01 §C break-glass `127.0.0.1:8080` dropped |
| Google OAuth | Testing mode and `drive.readonly` stay (projects sync needs it). | 05 layer 1 "drive.file only" |
| Write guard (EVO-2, shipped) | The `X-CareerOS-Client` header is required on every write. `X-CareerOS-Confirm` stays Google-only, as a sign of intent. Confirm dialogs show the output folder's name. | — |
| Content preview, one Doc per job | Move to the Application Studio: draft, then review, then export. Export updates one Doc per (job, doc type) in place. Versions stay in SQLite; Drive revisions keep the history. | 05 layer 3 |
| Step-up | A passkey (WebAuthn) unlocks writes. It comes **after** the domain move, because passkeys are bound to the domain. | 05 layer 5 passphrase/TOTP; `READ_ONLY_DEMO` dropped (household users write) |
| Edge | Tailscale SaaS (Headscale can come later). A custom Caddy build (Cloudflare DNS-01 + `tailscale/caddy-tailscale`) joins the tailnet as its own node. A grey-cloud A record points to that node's tailnet IP, so the app is tailnet-only. | 01 Headscale/Pangolin/Authentik deferred |
| Identity | Caddy's `tailscale_auth` passes the user's identity upstream with `header_up`. The app reads the header named in `AUTH_USER_HEADER` (EVO-3). The app gets **no host port**: only Caddy reaches it, over the Docker network. | 01 hardcoded header |
| Browser support | Baseline Newly Available features are allowed when they are feature-detected and degrade gracefully. No polyfills. Everything must work on current iOS Safari (as a PWA). This goes into AGENTS.md with EVO-12. | — |
| Backups | Litestream copies to a self-hosted **Garage** S3, run as a compose service with its own volume. It covers the control DB and every per-user DB, with a weekly restore drill (EVO-6). | 01/04 Cloudflare R2 |
| Images | Already distroless, multi-arch, with an SBOM and Trivy. Third-party images (Garage, Litestream, later Caddy) join the Trivy gate. | 01 "replace arm64-only" (already done) |
| AI | **Local only.** Every AI call goes to Ollama on the host. The subscription CLIs (`claude -p`, `agy -p`), the `ai-bridge` crate, tiers, the Usage Bar and spend caps are all removed. No LiteLLM (it had PyPI compromises in 2026). The model gets no tools. | 02 LiteLLM, hybrid routing, spend caps |
| AI harness | A custom Rust harness matters more than the model choice (EVO-10):<br>• Ollama's native `/api/chat`<br>• output forced into a JSON schema, with a reasoning field first and one retry<br>• every extracted fact must quote the posting word for word<br>• tailoring cites fact IDs from the user's dossier<br>• an 8k context built from boilerplate stripping plus FTS5<br>• versioned prompt files<br>• `ai-bench` with a golden set of about 30 postings (kept in `DATA_DIR`, never committed) to choose the model | 02 runtime options |
| Local models | **One model per task, chosen by the bench** (revised 2026-11-30).<br>• `ai-bench` picks a winner for each task (extraction, scoring, evaluation, digest, tailoring), plus an optional groundedness checker and an embedding model. It publishes the per-task table, with numbers only, as project evidence.<br>• Routing is a task-to-model table that defaults to one model.<br>• Background jobs are batched by model to limit swaps, and interactive calls prefer the model already loaded.<br>• Candidates: `qwen3.5:9b` (current, NVFP4/MLX), `gemma4:12b-nvfp4`, Granite 4.1 8B, and HalluGuard-4B as a checker experiment.<br>• Host: M2 mini with 16 GB. The container runtime is OrbStack, which gives memory back when idle (Docker Desktop was replaced on 2026-11-30). The GPU working set is about 10.7 GB, with one model loaded at a time unless the bench shows two fit. | — |
| Fit score | A deterministic Rust 4-part rubric (Role 35 / Level 25 / Company 25 / Logistics 15, named 2026-11-30; Company is fed by EVO-21) **replaces** `tier1_score`/`rubric_score`, which stay read-only for history. Targets come from a per-user `DATA_DIR` targets file.<br>**Relevance gates (2026-11-30):** discovery multiplies nightly volume, so a high score must mean a relevant job. Before any scoring, every job passes cheap **hard gates**:<br>• seniority and required years of experience against the owner's level, with a small tolerance<br>• location and work authorization<br>• dealbreakers<br>Gates are deterministic, and any model-extracted fields they use carry quotes. Then come the rubric, a **daily shortlist cap**, and per-source quality numbers that EVO-19 learns from.<br>**Breadth:** the owner is early career and open to the whole cloud, DevOps, SRE, platform and infrastructure family, so targeting is a broad role-family taxonomy gated by level. It is not a narrow title list. Weights and gates live in the targets file and are tuned on triage outcomes. | 02 `user_id` column moot (ADR-005 per-user DBs) |
| Scanner | **Three layers instead of a Node port.** Usage on 2026-11-29: 56 boards (Greenhouse 38, Ashby 14, Lever 3, Paylocity 1); the other 6 Node providers are unused.<br>(1) Lean Rust static scanners, then delete Node.<br>(2) **AI-led discovery** (revised 2026-11-30, EVO-18): the local model plans searches, code finds and fetches, and the model reads the pages. The sources are all legal and need no login:<br>• self-hosted SearXNG<br>• ATS probing (Common Crawl URL index, which has no US Lever boards; Comeet deferred)<br>• aggregator APIs (Adzuna, Arbeitnow, Himalayas, Remotive)<br>• job-alert emails via Gmail, which the local model reads<br>• HN "Who is Hiring"<br>• Bluesky and Mastodon, decided after the HN results (public Telegram channels are dropped: Telegram's terms forbid it)<br>Lightpanda renders JavaScript pages, and is built only if enough pages need it. The model has no tools and cannot browse on its own; code navigates.<br>(3) A suggestions loop: the local model learns from triage and proposes searches, boards and filter tweaks, and **the owner approves each one**.<br>Providers are added only when a board needs one. No agent browsing with the user's logins (Agent-Reach was rejected for the app: it copies login cookies, depends on cloud readers and pulls in heavy dependencies). | 01 full parity; 04 "scanner port" |
| Testing | The test pyramid is Rust API tests, Vitest/happy-dom, and a few Lightpanda smoke tests in CI (EVO-17). No Playwright for new tests and no screenshot tests. Visual checks are manual, on desktop and iPhone. | 03 Playwright screenshots |
| UX | Mode by mode, each in its own PR: tokens and the `ui/` cleanup, then the Triage Inbox, then the Pipeline Hub with a Google drawer, then the Application Studio. | — |

## Frontend guidance (Modern Web Guidance skill)

Every ticket that touches the web app starts with `npx -y modern-web-guidance@latest search "<task>"`. It retrieves the matching guides, checks the code against them, and ends its PR with a `### Modern Web Guidance` section. Guides to start from, per ticket:

| Ticket | Guide ids |
|---|---|
| EVO-4 domain move | `migrate-web-app-origin`, `install-web-app` (Safari and Firefox don't support origin migration, so iPhone users reinstall from the new origin) |
| EVO-5 passkey step-up | `passkeys`, `passkey-registration`, `passkey-reauthentication` (the server provides `rpId`, never `location.hostname`), `passkey-management` |
| EVO-12 tokens / `ui/` | `css`, `color`, `dark-mode`, `dark-mode-toggle`, `design-token-reactivity`, `typography`, `respect-os-text-scale`, `icons`, `browser-ui-theming`, `natural-interactions`, `content-first-noise-reduction`, `accessibility`, `dialog`, `light-dismiss-a-dialog`, `animate-to-from-top-layer`, `persistent-toast-notifications`, `position-aware-tooltips`, `viewport-aware-dropdowns`, `motion` |
| EVO-13 Triage Inbox | `swipe-to-remove`, `swipe-to-reveal`, `spatial-navigation`, `same-document-transitions`, `group-element-transitions`, `form-factor-adaptation`, `responsive-design`, `interactions-in-complex-layouts`, `identify-inp-causes`, `stack-drill-down` |
| EVO-14 Pipeline Hub + drawer | `responsive-table`, `sortable-table`, `navigation-drawer`, `state-aware-sticky-headers`, `single-line-overflow`, `defer-rendering-heavy-content`, `drag-and-drop`, `coordinate-global-events`, `calculate-event-differentials` |
| EVO-15 Studio | `sanitize-untrusted-html`, `trusted-types`, `highlight-text-ranges`, `copy-button`, `progress`, `scoped-component-transitions` |
| Cross-cutting | `security` (CSP), `privacy`, `performance`, `faster-spa-view-transitions` |

## Tickets (dependencies in brackets)

- **EVO-1** Scrub the blueprints, mockups and evolution skill to placeholders. *Done (#58).*
- **EVO-2** Finish the Google write guard (client header on every write, folder name in dialogs). *Done (#59).*
- **Track A: Edge and auth**
  - **EVO-3** Configurable `AUTH_USER_HEADER` + `/readyz`. [EVO-2]
  - **EVO-4** Caddy tailnet node (xcaddy build, DNS-01), compose with no app host port, docs for the OAuth redirect and CORS origin. [EVO-3]
  - **EVO-5** Passkey step-up to unlock outside writes. [EVO-4]
- **Track B: Backups**
  - **EVO-6** Litestream to Garage for the control DB and per-user DBs, a restore drill, third-party images in Trivy. [EVO-2]
- **Track C: Scanner**
  - **EVO-7** Lean Rust static scanner, in-process: Greenhouse/Ashby/Lever plus a generic JSON-LD page reader, a small guarded HTTP client (timeout, size cap, no redirects, a resolver that blocks private addresses), and a one-off shadow run against Node on the live boards. About 1,000–1,500 lines. [EVO-2]
  - **EVO-8** Lean Tier 0 and the switch-over: dedupe (`canonicalize_url_key` + the ATS posting id), a filter driven by the targets file, a ~40-line Unicode guard, then point scans at Rust. [EVO-7, EVO-11]
  - **EVO-9** Delete the Node scanner, its container and its CI job. [EVO-8]
  - **EVO-18** AI-led discovery, run locally, nightly.
    - **Plan:** the local model turns the targets file and triage outcomes into search queries, ATS domains and companies.
    - **Find:** self-hosted SearXNG; ATS probing (Common Crawl URL index; it has no US Lever boards, and a Comeet provider is deferred); aggregator APIs (Adzuna, Arbeitnow, Himalayas, Remotive); job-alert emails (LinkedIn, Indeed, Wellfound, Remotive) through the existing Gmail integration, read by the local model; HN "Who is Hiring". Bluesky and Mastodon are decided after the HN results. Telegram is dropped (its terms forbid it).
    - **Filter:** broad role families matched on titles, from the targets file. By default senior, staff, principal, lead, manager, director and level III and above are left out, as are postings that state more years than the candidate has plus one.
    - **Site terms:** a site's terms decide, not only its robots.txt. Remotive's forbid automated access to its site, so only its documented API is read.
    - **Libraries** (AGENTS.md rule 6): `robotxt` for robots.txt, `mail-parser` for alert mail, `tokio-tungstenite` if Lightpanda is built. The gateway is our own.
    - **Read:** code fetches through the guarded client, with Lightpanda for JavaScript pages if enough need it. The model extracts into the schema with verbatim quotes and has no tools.
    - **Route:** known ATS boards go to the static scanners. Everything else becomes a suggested job or board, treated as untrusted data.
    - **Rules:** no logins or cookies, robots.txt and per-site rate limits, and the owner approves new sources (EVO-19). [EVO-7, EVO-10]
  - **EVO-20** Candidate interview: once the base is in place (EVO-10, 11, 18), a structured interview with the owner builds a fuller dossier and targets file. It covers experience and its evidence, skills at honest levels, projects (career-os and stator included), interests, constraints, the role-family breadth, and positioning as an ahead-of-the-curve early-career candidate (platform engineering, IaC, Kubernetes, AI infrastructure and local LLM harnesses), always grounded in real evidence. Everything is stored in `DATA_DIR` as facts with IDs, never in git. The owner reviews every fact, with zero fabrication. Then the gates, weights and tailoring prompts are retuned against the new profile. [EVO-11, EVO-18]
  - **EVO-19** Suggestions loop: on a schedule, the local model reviews triage outcomes and proposes new search terms, companies to probe, and filter or weight tweaks, each with its reasons. The owner approves each one before the targets file or boards change. [EVO-11, EVO-13, EVO-18]
- **Track D: AI**
  - **EVO-10** Local-only AI: Ollama backend and harness (10a, shipped), `ai-bench` + golden set with a per-task model table and task-to-model routing (10c), then removal of the `ai-bridge` (10b). [EVO-2]
  - **EVO-11** `ExtractedJobFacts` storage, the hard relevance gates (seniority and years, location and authorization, dealbreakers), the 4-part fit rubric tuned for early career, a broad role-family taxonomy in the targets file, the daily shortlist cap, and per-source quality counts. [EVO-10]
  - **EVO-21** Company scout: a bounded local agent researches each company for the **Company** part of Fit (was Vibe/Culture). One research file per company, refreshed monthly, and weekly once a job is Saved. The model picks each next step from a fixed list of typed actions (`search`, `read` limited to result URLs or the company's own domain, `warn_notices`, `filings` from SEC EDGAR, `github_org`, `hn_mentions`, `our_history` for momentum, reposts and ghost jobs, `done`), at most about 8 steps. Rust runs every action under the EVO-18 fetch rules. A Reader extracts quoted, dated, sourced claims, a Skeptic pass marks weak ones, and Rust scores. Owner-pasted notes (such as a Glassdoor rating) count as a source; Glassdoor and Indeed themselves are never fetched. The UI shows cited signals, confidence, "ask in the interview" unknowns, and a Today watchlist for Applied jobs. **Owner decision (2026-11-30):** EVO-18's "the model has no tools" rule is loosened for this agent only: a fixed action list, no free-form URLs, no browser automation, no logins. [EVO-10, EVO-11, EVO-18]
- **Track E: UX**
  - **EVO-12** Design tokens, `ui/` cleanup, the UI contract in AGENTS.md. [EVO-2]
  - **EVO-22** Tactile redesign (`project/changes/EVO-22-tactile-redesign/`): contract, tokens and accent presets, shell and routes (Today `/`, New, Saved, Profile), Today, New, Saved and Job Detail, in five PRs. It replaces the EVO-12 look and the UI scope of EVO-13 and EVO-14. [EVO-12]
  - **EVO-13** *(UI superseded by EVO-22)* Triage Inbox: split pane, mobile swipe, J/K/E/X/S/Z, undo, Today's Focus. [EVO-11, EVO-12]
  - **EVO-14** *(UI superseded by EVO-22; the context drawer API stays)* Pipeline Hub (grouped TanStack table) + Google context drawer (`/api/jobs/:id/context`). [EVO-12]
  - **EVO-15** Application Studio: draft, then review, then export, one Doc per job and doc type, a model + duration pill. [EVO-11, EVO-14]
- **Track F: Web security and tests**
  - **EVO-16** Strict CSP (report-only first), Trusted Types, one renderer for untrusted text. [EVO-2]
  - **EVO-17** Lightpanda smoke tests in CI, replacing the Playwright suite. [EVO-12]

## Linear ID map

EVO-1 = JOB-8, EVO-2 = JOB-9, EVO-3 = JOB-10, EVO-4 = JOB-11, EVO-5 = JOB-12, EVO-6 = JOB-13, EVO-7 = JOB-14, EVO-8 = JOB-15, EVO-9 = JOB-16, EVO-10 = JOB-17, EVO-11 = JOB-18, EVO-12 = JOB-19, EVO-16 = JOB-20, EVO-13 = JOB-21, EVO-14 = JOB-22, EVO-15 = JOB-23, EVO-17 = JOB-24, EVO-18 = JOB-25, EVO-19 = JOB-26, EVO-20 = JOB-27, EVO-21 = JOB-28, EVO-22 = JOB-29.
