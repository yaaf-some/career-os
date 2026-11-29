# Project State (Elephant Handoff — career-os)

**Last updated:** 2026-11-29 · **Linear:** team `JOB` (`Mac Mini Rebuild (v1)`)
**Host:** **M2 Mac mini** (arm64). Installed: `claude`, `agy`, Rust 1.100, Docker Desktop. **ai-bridge live under launchd** (`~/.local/bin/career-os-ai-bridge`, `~/Library/LaunchAgents/com.career-os.ai-bridge.plist`).

## Current Focus

- **APP IS OFFLINE on purpose (owner's request, 2026-11-29):** both containers stopped. Do not start or deploy until the owner asks. Restart: `docker compose -p career-os start`. Nightly backup fails while stopped (it needs the app container).
- **Job-workspace redesign is merged:** `JOB-13` (`#39`, `#40`) and `JOB-14` (groundwork `#41`, units `#42`–`#51`, fixes `#52`). `#52` is merged but not deployed. `JOB-14` is archived.
- **`JOB-15` approved, in progress:** access guard plus household users, with one SQLite database per user (fully separate), a control database, onboarding and outside-write limits. Three PRs: A (#54) merged, B (#55) and C open. Not deployed; the app stays offline until the owner says. See `project/changes/JOB-15-access-guard/`.
- **Waiting on the owner (not verified):** iPhone swipe, board drag, safe areas and install; first real profile Doc move/sync (open "Show text in use": headings present, TBD parts absent); real tailor run (`JOB-12`); Gmail/Calendar actions; one real **Scan now**.
- **Open question:** set this repo's commit email to the GitHub noreply address, or leave Git settings alone? `user.email` is unset; history was not rewritten (hostname email is in older co-author trailers).

## Active Branches / In-Flight Work

- `main` (`f4c3cc3`) last deployed on M2, now stopped (`tailscale serve` port `8080` still configured; Google OAuth connected, Testing token expires weekly).

## Container Baseline

- `app`: `node:26` alpine -> `cargo-chef:0.1.78-rust-1.100.0-slim-trixie` -> `distroless/cc-debian13:nonroot` (~51 MB); `scanner`: `node:26` alpine (~188 MB, `USER 10001:10001`). Digest-pinned, hermetic Swagger UI, `read_only`/`cap_drop: [ALL]`, GHCR `linux/arm64` only.

## Upcoming Priorities

1. `JOB-15` PRs A → B → C; deploy only when the owner brings the app back online.
2. After the owner's checks, archive `JOB-12` and `JOB-13`; fix what they find. Small cleanups: unused `useTodayQuery`/`careerApi.getToday`/`todayFromApi`; remove merged worktrees under `.claude/worktrees/`.

## Recent Decisions

- `JOB-14` (ADR-004): the job workspace is the center; app rules and linked Google Docs layer over `DATA_DIR`; each route module registers its own routes and API docs.
- ADR-001 split-plane; ADR-002 tool-less bridge (`agy` custom agent + deny hook + deny settings + watchdog; stdin prompts; re-run `cli_smoke -- --ignored` after CLI upgrades).
- `JOB-9` capability tiers (`fast`/`balanced`/`deep`, `>= 75.0` escalation) & `auto` equal Claude/Gemini balancing live.
- `JOB-10` Warm Paper + Terracotta mobile-first PWA (`@base-ui/react`, `@tanstack/react-table` v9, Fit Horizon, Focus Triage + Undo, `⌘K` Quick Capture) synced to `docs/architecture.md` & `README.md`.
- `JOB-11` hardening: live 4xx/5xx over demo fallback, persisted/validated commute prefs, `GET /api/integrations/linear`, OAuth 303 redirect, `needs_reply` automated filter.
- `JOB-12` tailoring: `drive.file` HTML->Google Doc (optional `GOOGLE_DRIVE_OUTPUT_FOLDER_ID`, zero OAuth re-consent), `psych-and-vibe.md` excluded, fail-fast before AI, zero remaining web demo-fallback exceptions.
- GCP stays in Testing mode; `GOOGLE_DRIVE_PROJECTS_FOLDER_ID` strictly read-only; Cloudflare untouched.

## Standing Gotchas

- **Live instance:** compose project `career-os` (`docker compose -p career-os ...`); localhost calls (including `/`) need `Tailscale-User-Login`. Verify live API with `curl`.
- **Stacked PRs + squash merges:** retarget child PR base to `main` *before* merging parent with `--delete-branch` (or GitHub auto-closes child PR); never force-push or rebase pushed branches.
- **Web stack & fixtures:** `@tanstack/react-table` v9 uses `useTable` + `tableFeatures` + `columnHelper.columns([...])`; Base UI `SheetTitle` overrides `aria-label` on `role="dialog"`; changing `JobDetailResponse` requires `UPDATE_FIXTURES=1 cargo test -p career-os-api jobs_fixture`.
- SQLite migrations changing `CHECK` constraints (`evaluations`, `ai_usage_events`) require table recreation (`0006_normalize_ai_tiers.sql` pattern).
- `gh pr edit` fails (Projects classic GraphQL) -> use `gh api -X PATCH repos/<owner>/<repo>/pulls/<n>`; auto mode blocks `~/.claude/settings.json` and `automerge` label.
- Dependabot: pin Docker tags numerically (`26.13 > 26.9`); Node 26 LTS; Rust `cargo` on `/opt/homebrew/opt/rustup/bin`.
- `agy -p` ignores plain stdin; `permissions.deny` skips `search_web` (PreToolUse hook blocks it); Rust loopback TCP tests need unsandboxed run.
- Parallel builds: two at most (Pro 5-hour limit, disk); `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-{a,b}`.
- E2E: `cd e2e && npm test` (Playwright, synthetic data, ports 18100+; needs `web` built). Never point it at 8080/8787.
- Commit metadata is public too: use the GitHub noreply author (per command if `user.email` is unset) and squash with explicit `--subject`/`--body`, or GitHub adds co-author trailers with the local-hostname email.
- Zero PII/secrets in this public repo. Keep replies short (ADHD-friendly): answer/action first, clickable links.
