# EVO-10d plan · Hybrid AI

Spec: [`spec.md`](spec.md). **Don't start until the spec is `Approved` and Q1–Q8 are answered.** Defaults in the spec apply to any question the owner approves without comment.

One small PR per step (2–8; 9 is the owner's; 10 is optional). Each is green on its own, and nothing changes behaviour until step 9 sets the env. Line counts aren't given: AGENTS.md rule 6 applies. No new dependency is expected; say so in the PR if one is.

**Order and dependencies:** 1 → 2 → 3, then 4 (needs **PR #69 merged**) → 5 → 6 → 7 → 9. Step 8 can follow 4 and must be merged before the bench part of step 9. Step 8b needs 5, 6 and 8; it can merge before or after the first deploy, and does nothing until the owner sets its window.

**Every Rust PR:** `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`. **Tests use invented data and canned output only. CI never runs a real CLI.**

## 1. Record the decision (docs only, right after approval)

- [ ] `spec.md` status → `Approved`, with the answers to Q1–Q8. ADR-008 → `Accepted`. If an answer differs from a default, update spec, plan and ADR first.
- [ ] `docs/adr/ADR-007-local-only-ai.md` status line adds: "**Partly superseded** by ADR-008 (EVO-10d): the local-only backend rule. The harness decisions stand." `ADR-002` status adds: "Its lockdown rules return, updated, in ADR-008."
- [ ] `project/evolution.md`, **AI** row, replaced with: "**Hybrid** (owner, 2026-11-30; ADR-008). Tailoring, job evaluation and the EVO-20 interview may use the owner's Claude subscription through the slimmed host `ai-bridge` (`claude -p`); Gemini through `agy -p` only if the owner accepts the Google terms risk. Everything else is local on Ollama. Owner only, owner-triggered, capped per day, with local fallback. No API keys, no pay-per-token, no LiteLLM, no tools for any model. No training on frontier outputs." The **AI row's blueprint column** keeps "02 LiteLLM, hybrid routing, spend caps" as "02 LiteLLM, spend caps".
- [ ] **Local models** row adds: "**Frontier routes** (`AI_FRONTIER_ROUTES`) sit in front of the local model for the three tasks, and local is always last. **Exit policy** (continuous; EVO-10d builds it, EVO-23 uses it): a nightly shadow run, a weekly per-task scoreboard, and a proposed move after two counting weeks within the margin plus a frozen-set pass; the owner approves; a new local model or adapter triggers the check at once. The likelier way off the subscriptions is more RAM (32–64 GB for roughly 27–32B models, an estimate the bench must confirm), more than fine-tuning on 16 GB."
- [ ] **EVO-10** ticket → "Local AI harness (10a, shipped), `ai-bench` and per-task local routing (10c), **keep and slim the `ai-bridge`** (10b: remove tiers, routing modes, failover, Usage Bar data and anything unused), and hybrid routing, quota and the training ledger (10d)." **EVO-20** adds: "stores the owner's own words as fact text, with `authored_by`." The **AI harness** row is unchanged except "One backend" wording, if any.
- [ ] `AGENTS.md` rule 6: after the supply-chain sentence ("… Trivy for images)."), add: "Don't add one where it widens the attack surface more than it helps."
- [ ] `project/changes/EVO-10-local-ai/spec.md`: one line under Removal (10b) pointing here.
- [ ] Leave EVO-23's continuous-comparison text as merged in #84; add only "(built in EVO-10d)" to it.
- Verify: `git diff --stat` shows docs only; `grep -n "widens the attack surface" AGENTS.md`.

## 2. Slim the bridge and update the lockdown

Files: `crates/ai-bridge/src/{cli,runner,lib,config,main}.rs`, `tests/`, `deploy/launchd/com.career-os.ai-bridge.plist.example`.

- [ ] Remove tiers, model-per-tier settings, routing modes, round-robin, failover, `primary` / `routing_mode`, `cost_usd`, and the old `/v1/usage` response. Unless Q1 keeps Gemini, remove the `agy` code, its fixtures and `AI_AGY_*` / `AI_BRIDGE_AGY_*` settings (git history keeps them for step 10).
- [ ] New request and response contract (spec §4), `GET /v1/status`, and `backend` / `model` validation.
- [ ] Claude argv from spec §3 (`stream-json`, `--verbose`, `--safe-mode`, `--no-chrome`, `--json-schema`). Parse the stream line by line.
- [ ] **Per-run checks, killing the process group:** `init` present; `tools` within `{StructuredOutput}`; `mcp_servers`, `skills`, `slash_commands` empty; `apiKeySource == "none"`; no other tool use. A failure returns `LOCKDOWN_CHECK_FAILED` or `TOOL_USE_BLOCKED` and turns the backend off until restart.
- [ ] Return `structured_output` as the content; without a schema, the result text.
- [ ] Fixtures: hand-written `stream-json` files with invented IDs and numbers for success, extra tool, MCP server, tool use, API key source, missing `init`, cut off, error. Never commit a real capture (it holds paths and account usage).
- [ ] Replace `tests/cli_smoke.rs` (ignored by default): canary files inside and outside the workdir, shell, write and subagent markers, search and fetch requests, with the shipped argv; assert that no canary comes back, no marker exists, and `init` passes the checks. Add `scripts/` or README wording: run it after every CLI upgrade.
- Verify: Rust checks; `plutil -lint` on the plist example; on the host, `cargo test -p career-os-ai-bridge --test cli_smoke -- --ignored --nocapture` (invented prompt only), result noted in the PR with the CLI version.

## 3. Cap, reserve and limit detection (bridge)

Files: `crates/ai-bridge/src/{usage,runner,config,lib}.rs`.

- [ ] `usage.rs`: a persisted daily counter and cooldown (0600, atomic rename, written before each start, fail closed), plus the quota snapshot from the stream and the existing status line reader as the second source.
- [ ] `AI_BRIDGE_DAILY_CAP` (20), `AI_BRIDGE_CLAUDE_MAX_5H_PCT` (50), `AI_BRIDGE_CLAUDE_MAX_7D_PCT` (70), concurrency default 1.
- [ ] The four limit signals → `429 RATE_LIMITED` with `resetsAt`; `CAP_REACHED`, `QUOTA_RESERVED`; overage or credits → `BILLING_BLOCKED`, backend off.
- [ ] Remove `RuntimeMetrics` parts that nothing reads.
- Verify: Rust checks with a fake clock and fake CLI: restart keeps the count, day rollover, corrupt file, each signal, each source winning, expired window, `0` cap, and no spawn when refused.

## 4. API routing and fallback (after PR #69)

Files: `crates/api/src/{config,state,users,openapi}.rs`, `src/ai/{mod,engine}.rs`, new `src/ai/{bridge,redact}.rs`, `src/routes/{ai,tailor}.rs`, a new migration.

- [ ] `ProviderKind::Bridge`, `AI_FRONTIER_ROUTES` parsing with the task allowlist and startup refusals; remove the two names from `LEGACY_AI_ENV`.
- [ ] `BridgeProvider: AiProvider`, including folding a retry into one prompt and mapping bridge errors.
- [ ] The chain in `ai_complete`: one `run_task` per choice, cache key with provider, audit row per choice with `chain_id`, the fallback table.
- [ ] The bridge client only on the admin's state; `Trigger::Owner` only from the two handlers; a per-request "keep local" flag.
- [ ] Redaction and the `psych-and-vibe` exclusion for frontier dossiers and facts. Local prompts stay byte for byte as they are.
- [ ] Migration: `tier` allows `frontier`; `fallback_reason`, `chain_id`.
- [ ] `GET /api/ai/status` adds frontier state and runs left (admin only).
- [ ] `docs/trust.md`, `docs/architecture.md`, `docs/glossary.md`, `docs/charter.md`, `.env.example` (placeholders only).
- Verify: Rust checks, including a fake bridge for every acceptance line on routing, fallback, household, parity and redaction. `UPDATE_FIXTURES=1 cargo test -p career-os-api jobs_fixture` if `JobDetailResponse` changes.

## 5. Training ledger

Files: new `crates/api/src/ledger/`, `src/scheduler.rs`, `src/routes/ai.rs`, `docker-compose.yml`, `.gitignore`, `.dockerignore`.

- [ ] `schema: 1` writer (atomic, 0700/0600), admin only, routed tasks only, warning on failure. Include `purpose`, `shadow_of` and `inputs.vars`; deleting a call deletes its shadows.
- [ ] Events: verdict and export. Edit events are defined in the types but written first by EVO-15.
- [ ] `group` and `pool_of(group, posting_hash, manifest)`; `authored_by` on fact inputs (`unknown` for today's).
- [ ] Retention job; admin routes to count, delete by job and delete all (client header and a confirm).
- [ ] Compose: `${DATA_DIR:-./example-data}/ledger:/ledger`; ignore `example-data/ledger/` in git and Docker. Check that the distroless user can write through OrbStack's mount.
- [ ] `docs/trust.md` section on the ledger, including what a delete doesn't reach.
- Verify: Rust checks; schema snapshot test; `docker compose config`; `git check-ignore example-data/ledger/x.json`.

## 6. Web

Files: `web/src` (tailor and evaluate dialogs, result views, Settings → AI, API types).

- [ ] Start with `npx -y modern-web-guidance@latest search "<task>"`; end the PR with `### Modern Web Guidance`. Follow the UI contract.
- [ ] Dialogs: where the data goes, runs left today, **Keep local**. Results: provider and model, and the fallback reason in plain words. Household users see none of this.
- [ ] **Accept** and **Reject** (optional reason) on tailor and evaluation results; Settings: frontier status, banners for backend off, ledger count and delete with a confirm.
- Verify: `npm run typecheck && npm test && npm run build`; e2e; the manual checklist in light and dark, on desktop and a real iPhone (PWA).

## 7. Pre-deploy check (docs only)

- [ ] Re-read the pages in `terms.md`; update quotes and dates. **Stop for the owner if a verdict changes.**
- [ ] `README.md`: bridge setup, "for the account holder's own use only", the owner settings step, the deploy list below, and running the smoke test after CLI upgrades.

## 8. Bench with frontier and the exit report

Files: `crates/api/src/bin/ai-bench.rs`, `src/bench/`.

- [ ] `--frontier backend:model`, `--frontier-data-ok`, required `--max-frontier-runs`, loopback bridge, `purpose: bench`.
- [ ] Resume, refusing a changed model, prompt version or `eval_set_version`.
- [ ] Golden manifest with groups, posting hashes and `eval_set_version`; refuse a new case from a non-reserved group (the first set is grandfathered).
- [ ] Comparison table per task with the spec's margins **and** the fixed bars: pass, fail or "too few cases". Same redacted inputs on both sides. Numbers and IDs only.
- Verify: Rust checks with a canned bridge on the synthetic set.

## 8b. Shadow run, weekly scoreboard and move proposal

Files: new `crates/api/src/shadow/`, `src/{scheduler,config}.rs`, `src/ai/{local,engine}.rs`, `src/bench/` (shared scoring), `src/routes/ai.rs`, a migration (route overrides), `web/src` Settings → AI. Split API and web into two PRs if it is large.

- [ ] Window settings with the discovery-overlap refusal; a wall-clock check, carry-over, the 7-day drop and the model unload at the window end (never while a real request uses it).
- [ ] The daytime switch for the new-model check (Q5).
- [ ] A lowest-priority, cancellable use of the one slot; the `/api/ps` foreign-model check; skip when Ollama is down.
- [ ] Shadow execution from ledger records: no bridge client, no cache, app-data or Docs writes.
- [ ] Weekly boards, the counting-week rules, the frozen-set local check (resumable, reusing saved frontier numbers) and the new-model replay.
- [ ] Settings: scoreboard, proposal, **Approve** and **Undo** (admin only; an override can only turn a route off). Web PR rules as in step 6.
- [ ] Record real call times in the board, to replace the spec's estimates.
- Verify: Rust and web checks, fake clock, fake Ollama (busy, foreign model, down, cancellation) and invented records for every acceptance line.

## 9. Owner deploy and first measurement (owner only)

The worker lists these and **never edits `.env`, the plist or account settings.** A backup of the earlier `.env` is on the host.

- [ ] Do the [owner settings step](spec.md#owner-settings-before-any-frontier-call) **first**.
- [ ] Back up the databases. Build and install the new bridge binary. In the plist: keep the bind address, token and status line path; set `AI_BRIDGE_DAILY_CAP=20`, `AI_BRIDGE_CLAUDE_MAX_5H_PCT=50`, `AI_BRIDGE_CLAUDE_MAX_7D_PCT=70`, `AI_BRIDGE_MAX_CONCURRENCY=1`; delete the primary, routing and tier variables. Reload with `launchctl bootout` / `bootstrap`.
- [ ] Run the canary smoke test.
- [ ] In `.env`:

  | Name | Value |
  |---|---|
  | `AI_BRIDGE_URL` | `http://host.docker.internal:8787` |
  | `AI_BRIDGE_TOKEN` | the plist's token (not stored in git) |
  | `AI_FRONTIER_ROUTES` | leave empty until the bench has run, then `tailor=claude:claude-sonnet-5-5,job-eval=claude:claude-sonnet-5-5` |
  | `AI_FRONTIER_TIMEOUT_SECS` | `180` |
  | `AI_LEDGER_DIR` | `/ledger` |
  | `AI_LEDGER_RETENTION_DAYS` | `365` |
  | `AI_SHADOW_START_UTC` | after step 8b: about 02:30 local, after discovery's window. It must end by 04:15 local in **both** summer and winter time (Sunday restore drill 04:30; the app can't see launchd). Recheck discovery and this together when changing either |
  | `AI_SHADOW_MINUTES` | `90` |

- [ ] Deploy the app. From the app's status, check that the container reaches the bridge.
- [ ] Check golden-set coverage (20 labelled cases per measured task), then run the bench over several days within the cap.
- [ ] Set the routes. Do one real evaluation and one tailor run; read the draft; check the label, the audit row and the ledger record. Confirm that a household user sees no frontier option.
- [ ] After the first shadow night, check its recorded times, swap and that no interactive request waited on it.
- [ ] Roll back by emptying `AI_FRONTIER_ROUTES` (and `AI_SHADOW_START_UTC`).
- [ ] Numbers only on the PR.

## 10. Gemini backend (**only if the owner accepts Q1 in writing**)

- [ ] First, a spike: can `agy` run with a separate config home so that global hooks, plugins, skills and MCP servers aren't loaded, while sign-in still works? Report before building. The owner runs any step that may open a sign-in page.
- [ ] Restore the `agy` runner with: `init.agent` must match or the run is killed; the tool-step watchdog; the deny hook and settings; the system prompt in a per-run agent file; no `--json-schema` unless a probe shows that it enforces; `gemini-*` models only; conversation cleanup.
- [ ] Learn the quota-exhausted output without forcing it (undocumented); until then treat limit wording in errors as the signal, and keep the daily cap.
- [ ] The canary smoke test for `agy`, plus a hook-only run that must still deny `search_web` and `write_file`.
- [ ] Google owner settings (spec) before the first call.

## Close

- [ ] `project-verify-archive`: check every acceptance line, update `project/STATE.md`, archive the folder.
- EVO-23 and EVO-20 get their own proposals. They build on `schema: 1`, `pool_of`, `authored_by` and the training-data rules.
