# career-os evolution (EVO) — roadmap and decisions

**Status:** Decisions recorded 2026-11-29 (owner grill). Ticket list pending owner OK before Linear creation.
**Linear:** new team `EVO` ("Evolution"). Old local ids `JOB-8`…`JOB-16` stay as history.
**Source blueprints:** `docs/specs/01`–`05` (to be scrubbed to placeholders and committed in EVO-1).
**Execution:** parallel Orca workers, one worktree + PR per track; each ticket still needs an approved `project/changes/<id>-<slug>/spec.md` + `plan.md` (AGENTS.md rule 4).

## Decisions

| Area | Decision | Corrects / overrides the blueprint |
|---|---|---|
| Scope | Full overhaul (blueprints 01–03, 05). Time box dropped. `stator` out of scope. | 04's "1–2 weekends" |
| Security posture | Proportionate: tailnet-only perimeter, no break-glass paths, no ceremony. | 01 §C break-glass `127.0.0.1:8080` dropped |
| Google OAuth | Testing mode stays; `drive.readonly` stays (projects sync). | 05 layer 1 "drive.file only" |
| JOB-16 | Rework then ship: CSRF header on **every** write (closes the no-`Origin` gap in `middleware/csrf.rs`), output folder name in confirm dialogs. `X-CareerOS-Confirm` stays Google-only (intent). | — |
| Content preview, one Doc per job | Move to Application Studio: draft → review → export; export updates one Doc per (job, doc type) in place; versions stay in SQLite, Drive revisions keep history. | 05 layer 3 |
| Step-up | Passkey (WebAuthn) write unlock, **after** the domain move (passkeys bind to the domain). | 05 layer 5 passphrase/TOTP; `READ_ONLY_DEMO` dropped (household users write) |
| Edge | Tailscale SaaS (Headscale-ready later). Custom Caddy build (Cloudflare DNS-01 + `tailscale/caddy-tailscale`) joins the tailnet as its own node; grey-cloud A record → that node's tailnet IP; tailnet-only. | 01 Headscale/Pangolin/Authentik deferred |
| Identity | Caddy `tailscale_auth` → `header_up` identity; app reads configurable `AUTH_USER_HEADER`. App gets **no host port**: only Caddy reaches it on the Docker network. Local checks via the domain or `docker compose exec`. | 01 hardcoded header |
| Browser support | Baseline Newly Available features are allowed when feature-detected and degrading gracefully; no polyfills; must work on current iOS Safari (PWA). Goes into AGENTS.md with EVO-12. | — |
| Backups | Litestream → self-hosted **Garage** S3, added as a compose service with its own volume (local is fine). Control DB + every per-user DB. Restore drill script. | 01/04 Cloudflare R2 |
| Images | Already distroless + multi-arch + SBOM + Trivy; add the Caddy image to the gate; musl `scratch` only if cheap. | 01 "replace arm64-only" (already done) |
| Scanner | Full Rust parity (10 ATS providers + Reddit + Himalayas + SSRF guards: `_ip-guard`, `_safe-url`, connection scope), run side by side, then delete Node. Lightpanda only if a provider proves to need JS. | — |
| AI gateway | **Native Rust router**, no LiteLLM (2026 PyPI compromises; extra RAM). OpenAI-compatible client, task aliases, daily spend cap, cache, audit log in SQLite, `LOCAL_LLM_CONCURRENCY=1`, never silently fall back local → subscription. | 02 LiteLLM |
| Local models | Ollama (MLX on the Mac host; container with GPU passthrough on a future Linux box). Qwen3.5-9B primary, Gemma 4 E4B batch. App only knows an OpenAI-compatible URL. | 02 runtime options |
| Fit score | Deterministic Rust 4-part rubric (stack 35 / scope 25 / growth 20 / comp 20) **replaces** `tier1_score`/`rubric_score` (kept read-only for history). Targets from a per-user `DATA_DIR` targets file. Studio gated to shortlisted (`403`). | 02 `user_id` column moot (ADR-005 per-user DBs) |
| UX | Mode by mode: tokens/`ui/` cleanup → Triage Inbox → Pipeline Hub + Google drawer → Application Studio. Each its own PR. | — |

## Frontend guidance (Modern Web Guidance skill)

Every web-touching ticket starts with `npx -y modern-web-guidance@latest search "<task>"`, retrieves the matching guides, checks the code against them, and ends its PR with a `### Modern Web Guidance` section. Guides to start from per ticket:

| Ticket | Guide ids |
|---|---|
| EVO-4 domain move | `migrate-web-app-origin` (`migrate_from`/`migrate_to` manifest fields; unsupported in Safari/Firefox, so iPhone users reinstall from the new origin), `install-web-app` |
| EVO-5 passkey step-up | `passkeys`, `passkey-registration`, `passkey-reauthentication` (server-provided `rpId`, never `location.hostname`), `passkey-management` |
| EVO-12 tokens / `ui/` | `css`, `color`, `dark-mode`, `dark-mode-toggle`, `design-token-reactivity` (density modes), `typography`, `respect-os-text-scale`, `icons`, `browser-ui-theming`, `natural-interactions`, `content-first-noise-reduction`, `accessibility`, `dialog`, `light-dismiss-a-dialog`, `animate-to-from-top-layer`, `persistent-toast-notifications`, `position-aware-tooltips`, `viewport-aware-dropdowns`, `motion` |
| EVO-13 Triage Inbox | `swipe-to-remove`, `swipe-to-reveal`, `spatial-navigation` (J/K), `same-document-transitions`, `group-element-transitions`, `form-factor-adaptation`, `responsive-design`, `interactions-in-complex-layouts`, `identify-inp-causes`, `stack-drill-down` |
| EVO-14 Pipeline Hub + drawer | `responsive-table`, `sortable-table`, `navigation-drawer`, `state-aware-sticky-headers`, `single-line-overflow`, `defer-rendering-heavy-content`, `drag-and-drop`, `coordinate-global-events`, `calculate-event-differentials` |
| EVO-15 Studio | `sanitize-untrusted-html`, `trusted-types`, `highlight-text-ranges` (citations), `copy-button`, `progress`, `scoped-component-transitions` |
| Cross-cutting | `security` (CSP), `privacy`, `performance`, `faster-spa-view-transitions` |

## Tickets (proposed; dependencies in brackets)

- **EVO-1** Scrub blueprints, mockups and evolution skill to placeholders; commit.
- **EVO-2** Finish JOB-16 (CSRF header on all writes, folder name in dialogs), ship, deploy with `GOOGLE_WRITES_ENABLED=true`.
- **Track A — Edge & auth**
  - **EVO-3** Configurable `AUTH_USER_HEADER` + `/readyz`. [EVO-2]
  - **EVO-4** Caddy tailnet node (xcaddy build, DNS-01), compose without app host port, OAuth redirect/CORS origin docs. [EVO-3]
  - **EVO-5** Passkey step-up unlock for outside writes. [EVO-4]
- **Track B — Backups**
  - **EVO-6** Litestream → Garage for control + per-user DBs; restore drill; Caddy image in Trivy gate. [EVO-2]
- **Track C — Scanner**
  - **EVO-7** Rust scanner core: HTTP, SSRF guards, cache, Greenhouse/Lever/Ashby/JSON-LD. [EVO-2]
  - **EVO-8** Remaining providers + Reddit + Himalayas; side-by-side parity report. [EVO-7]
  - **EVO-9** Remove the Node scanner (Lightpanda only if EVO-8 shows a need). [EVO-8]
- **Track D — AI**
  - **EVO-10** Native Rust AI router + Ollama host setup. [EVO-2]
  - **EVO-11** `ExtractedJobFacts` + 4-part fit rubric + targets file + shortlist gate. [EVO-10]
- **Track E — UX**
  - **EVO-12** Design tokens, `ui/` cleanup, UI contract in AGENTS.md. [EVO-2]
  - **EVO-13** Triage Inbox: split pane, mobile swipe, J/K/E/X/S/Z, undo, Today's Focus. [EVO-11, EVO-12]
  - **EVO-14** Pipeline Hub (grouped TanStack table) + Google context drawer (`/api/jobs/:id/context`). [EVO-12]
  - **EVO-15** Application Studio: draft → review → export, one Doc per job/type, cost pill. [EVO-11, EVO-14]
- **Track F — Web security**
  - **EVO-16** Strict CSP, Trusted Types, sanitize untrusted HTML (job postings, AI output) across the web app. [EVO-2]
