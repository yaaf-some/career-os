# Project State (Elephant Handoff — career-os)

**Last updated:** 2026-11-30 · **Linear:** new team `EVO` for the overhaul (owner creates it; then 16 issues from `project/evolution.md`). `JOB` ends at `JOB-7`; `JOB-8`–`JOB-16` are local ids.
**Host:** **M2 Mac mini** (arm64): `claude`, `agy`, Rust 1.100, Docker Desktop. **ai-bridge under launchd** (`~/.local/bin/career-os-ai-bridge`, `~/Library/LaunchAgents/com.career-os.ai-bridge.plist`).

## Current Focus

- **Evolution overhaul (EVO).** Decisions and tickets: `project/evolution.md` (wins over `docs/specs/` blueprints). Runner skill: `career-os-evolution`. Execution: parallel Orca workers, one worktree + PR per track, each ticket via `project-propose` first.
- **EVO-1** (roadmap, scrubbed blueprints/mockups, skill): PR #58, branch `docs/EVO-1-evolution-blueprints` (worktree `.claude/worktrees/evo-1`).
- **EVO-2** (= JOB-16 + rework: `X-CareerOS-Client` on every write, folder name in dialogs): branch `feat/JOB-16-google-write-guard`, PR pending/open. Checks: Rust 225+68, clippy/fmt clean, web 170 + typecheck + build, e2e 79+2 pass.
  - **Deploy:** set `GOOGLE_WRITES_ENABLED=true` in the live `.env` (via `env_file`; no compose default) and confirm the admin has an output folder. Local `curl` writes now need `-H 'X-CareerOS-Client: cli'`.
- **EVO-6** (Litestream → Garage, Linear JOB-13): branch `yaaf-some/evo-6`, PR pending. **Deploy:** add `GARAGE_RPC_SECRET`, `LITESTREAM_ACCESS_KEY_ID`, `LITESTREAM_SECRET_ACCESS_KEY` to the live `.env` (see `.env.example`), `up -d garage`, `scripts/garage-init.sh`, `up -d`, `scripts/restore-drill.sh`; install `com.career-os.restore-drill`. Litestream Trivy ignores expire 2027-01-31.
- **EVO-7** (lean Rust scanner, `project/changes/EVO-7-lean-scanner/`): built, not wired in, PR #66 from `yaaf-some/evo-7-lean`. After merge, an owner-approved deploy (DB backup first), then the shadow run (`docs/architecture.md`); only provider totals on the PR. Meeting the parity bar unblocks EVO-8, which needs the posting guard before any ingest. Then archive the change.
- **EVO-10a follow-up** (grounding, fact aliases, slot wait; `project/changes/EVO-10-local-ai/followup-grounding.md`): PR from `yaaf-some/evo-10-grounding`, before EVO-10c. Deploy: if the live `.env` sets `AI_LOCAL_SLOT_WAIT_SECS=60`, change it to 180.
- **Sidecar bug (found in EVO-7, not fixed):** Greenhouse, Lever and Ashby `postedAt` numbers become `null` in `scanner/src/pipeline.mjs`, so no posting date or age cutoff for them.
- **UI/UX Redesign (fresh start):** Direction in `docs/design/README.md` (+ `project/design-direction.md`): Apple/Craft/Arc tactile, tinted frame + pickable accent, SF Pro + New York, Today-first 3+1 nav, 2-col job detail. **Terms agreed 2026-11-30:** Triage → New, Jobs tab → Saved (every job; first stage named Jobs), Files → Profile, Fit parts Role/Level/Company/Logistics (company research = EVO-21 Company scout agent, JOB-28; Glassdoor can't be fetched). **EVO-22 (JOB-29) approved:** `project/changes/EVO-22-tactile-redesign/`, five stacked PRs; PR 1 (contract, tokens, accent presets) on `yaaf-some/evo-22-1`.
- **Next:** owner merges #58 and EVO-2 → create EVO issues in Linear → propose the track tickets (EVO-3, 6, 7, 10, 12, 16 can start in parallel) → Orca workers.
- **Live:** `main` `ce3136c` (JOB-15). Backup `career-os-*-pre-job15.db`; image `career-os-app:pre-job15`.
- **Waiting on the owner (not verified):** iPhone swipe/drag/safe areas/install; first real profile Doc move; real tailor run (`JOB-12`); Gmail/Calendar actions; one real **Scan now**.

## Open questions

- Delete the stray root file `0` (tailscale output)? Never commit it.
- modern-web-guidance plugin is out of date (reinstall from the `GoogleChrome/modern-web-guidance` marketplace).
- **EVO-16 report-only week:** after deploying PR A, use the app on Mac + iPhone, then `docker compose -p career-os logs app | grep csp-report`; zero real reports → PR B (enforce, drop `/api/csp-report`). EVO-17 follow-up: a Lightpanda smoke test asserting no `securitypolicyviolation` on load, if Lightpanda reports them.

## Recent Decisions

- EVO (2026-11-29): full overhaul, no time box, `stator` out of scope; proportionate security (no break-glass); Testing mode + `drive.readonly` stay; Caddy tailnet node (`caddy-tailscale`) sets identity, app has no host port; native Rust AI router (no LiteLLM) + Ollama; 4-part fit rubric replaces old scores, targets in `DATA_DIR`; Rust scanner at full parity; Litestream → Garage in compose; UX mode by mode; passkey step-up after the domain move.
- `JOB-16`: guard order confirm header → kill switch → Google token → output folder → repeat key → hourly cap → daily limit.
- `JOB-15` (ADR-005): one SQLite database per household user. `JOB-14` (ADR-004), ADR-001 split-plane, ADR-002 tool-less bridge.

## Standing Gotchas

- **CSP (EVO-16):** no inline `<script>`/`<style>` in `index.html` (boot code is `web/public/boot.js`), no HTML sinks in `web/src` (`no-html-sinks.test.ts`); untrusted text only via `lib/untrusted`. Base UI runs under `CSPProvider disableStyleElements`.
- **Writes need `X-CareerOS-Client`** (web sends it; Rust tests use `crate::test_client()`; e2e via `extraHTTPHeaders`, so a "no header" e2e test must use plain `fetch`). Google writes also need `X-CareerOS-Confirm: true` (`confirmedWrite()`; tests `Confirm::yes()`).
- **Live instance:** `docker compose -p career-os ...`; localhost calls need the `AUTH_USER_HEADER` header (default `Tailscale-User-Login`). `/readyz` checks the DBs are writable.
- **Stacked PRs + squash:** retarget the child to `main` *before* merging the parent with `--delete-branch`; never force-push.
- **Fixtures:** changing `JobDetailResponse` needs `UPDATE_FIXTURES=1 cargo test -p career-os-api jobs_fixture`. `CHECK` changes need table recreation (`0006` pattern).
- `gh pr edit` fails → `gh api -X PATCH repos/<owner>/<repo>/pulls/<n>`. Auto mode blocks `~/.claude/settings.json` and the `automerge` label.
- Rust `cargo` is on `/opt/homebrew/opt/rustup/bin`. Loopback TCP tests and e2e need an unsandboxed run. Two builds at most: `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-{a,b}`. BSD `sed`.
- E2E: `cd e2e && npm test` (ports 18100+, needs `web` built). Never point it at 8080/8787.
- Commit as `yaaf-some` noreply; squash with an explicit `--subject`/`--body`. Zero PII or secrets (scan untracked files too).
