# EVO-10 plan · Local-only AI: Ollama backend, harness, remove the ai-bridge

Three PRs, each on its own branch from `main`, in this order:

- **EVO-10a:** backend, harness, every call switched.
- **EVO-10c:** the bench, which sets the defaults.
- **EVO-10b:** deletes the bridge and its UI.

10a also removes the API-side bridge client, because unused code fails `clippy -D warnings`. 10b can follow 10a at any time.

**Checks:**
- Rust, after every Rust step: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`.
- Web, after every web step: `cd web && npm run typecheck && npm test && npm run build`.

At most two builds (`CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-{a,b}`). TCP tests and e2e need an unsandboxed run.

## EVO-10a: backend + harness

1. [x] **Config** (`crates/api/src/config.rs`, `.env.example`)
   - Add the `AI_LOCAL_*`, `LOCAL_LLM_CONCURRENCY`, `AI_CACHE_TTL_HOURS` and `AI_FACTS_TOP_K` variables.
   - Remove `AI_BRIDGE_*` and `AI_AGY_DAILY_CALL_LIMIT`, warning once if they are still set.
   - Refuse `:cloud` model names.
   - Verify: config unit tests (defaults, clamps, cloud refusal).
2. [x] **Migration** (`crates/api/migrations/0011_local_ai.sql`)
   - Rebuild the three tables, add the new columns, `ai_cache`, `profile_facts` and `profile_facts_fts`.
   - First run `grep REFERENCES crates/api/migrations` to confirm the three tables are leaves.
   - Verify: a migration test on a DB seeded with old rows; a test that `CREATE VIRTUAL TABLE … USING fts5` works in the bundled SQLite.
3. [x] **Ollama provider** (new `crates/api/src/ai/local.rs`, a fake-Ollama test server)
   - `/api/chat` with `format`, `think`, `options` (`num_ctx`, `num_predict`, `temperature`). Map `done_reason`, `prompt_eval_count` and `eval_count`. Reject `tool_calls`.
   - Add the FIFO slot with its wait.
   - First check Ollama's docs: `format` accepting a JSON schema, property order kept, and `think` on Qwen and Gemma.
   - Verify: fake-Ollama body and response tests; down, timeout and 5xx mapping; two concurrent calls never overlap.
4. [x] **Schemas and validation** (new `crates/api/src/ai/schema.rs`; output types in `ai/mod.rs` derive `ToSchema` with `reasoning` first)
   - Inline utoipa's schema into a self-contained JSON Schema.
   - Validate with serde plus per-task rules.
   - Retry once with the error, and handle truncation.
   - Verify: a snapshot test of the inlined schema for each task (no `$ref`, `reasoning` first); retry, `invalid` and `truncated` tests on fake Ollama.
5. [x] **Prompt files** (new `crates/api/prompts/<task>/v1.md`; `ai/prompts.rs` loader using `include_str!`)
   - Move the system and user text of today's builders into v1 files, keeping the delimiter defusing.
   - Front matter carries `version`, `think`, `temperature` and `num_predict`, with optional `v1.<model-family>.md` overrides.
   - Verify: loader tests (front matter, override chosen by model family, unknown family falls back); every task has a v1.
6. [x] **Seam, cache, audit, call sites** (`state.rs`, `routes/ai.rs`, `routes/tailor.rs`, `routes/settings.rs`, `scheduler.rs`, `main.rs`, every `AppState` constructor: `lib.rs` (3), `users.rs` (2), `users_tests.rs`, `state.rs` `for_test`)
   - Add `ai_complete::<T>`, `Routed`, `Wait` and `AiTask`.
   - Switch triage to one job per call.
   - Delete `HostBridgeProvider`, `fake_bridge`, the tier and routing types and `AiProvider::usage`.
   - Add the daily purge of the cache.
   - Verify: batch `QueuedLocal` (job untouched, audit row), interactive 503s, a cache hit and tailoring never cached, no cache shared across two user DBs, audit rows carrying `prompt_version` and `model`. `grep -n "\.complete(" crates/api/src` shows only the seam.
7. [x] **Small context** (new `crates/api/src/ai/posting.rs`; `profile/facts.rs` fact bank and FTS5 rebuild on profile and project-doc reload)
   - Boilerplate stripping, fact IDs, top-K selection and the token budget.
   - Verify:
     - stripping tests on synthetic postings (EEO, benefits and about-us removed; requirements kept);
     - fact IDs stable across reloads;
     - FTS5 ranks the expected synthetic facts;
     - every synthetic prompt fits `num_ctx`.
8. [x] **Quotes and `jd-extract`** (new `crates/api/src/ai/quotes.rs`, the `ExtractedJobFacts` type with `quote` per fact, `prompts/jd-extract/v1.md`)
   - Add the `unicode-normalization` direct dependency (already in `Cargo.lock`).
   - Verify:
     - matches after NFKC, case and whitespace folding (full-width digits, NBSP);
     - a made-up quote drops the fact and counts it;
     - `cargo tree -d` shows no new crate.
9. [x] **Fact-ID tailoring and export** (`ai/grounding.rs`, `routes/tailor.rs`, `openapi.rs`)
   - The new tailor schema, the Markdown renderer, the ID, number and name checks, and flagged runs saved unexported with `cited_facts_json`.
   - Add `POST /api/jobs/{id}/tailor/runs/{run_id}/export` under the JOB-16 guard.
   - Verify:
     - unit tests (unknown ID, item with no ID, invented metric, year or employer flagged; company and title allowed in the cover letter);
     - a route test where a flagged run makes zero fake-Drive calls and its export makes both Docs once with the confirm header;
     - old versions still render.
10. [x] **Status endpoint** (`routes/ai.rs`: `GET /api/ai/status` replaces `/api/ai/usage`)
    - Verify: tests for unconfigured, offline, ready and busy.
11. [x] **Web minimum** (`web/src/api/*`, `components/StatusFooter.tsx`, `components/AlertBanner.tsx`, `features/job/documents/*`, `features/job/fit/*`)
    - Add the status chip and offline banner, drop the tier pickers, and show the flag list and an "Export anyway" confirm.
    - Run `npx -y modern-web-guidance@latest search "status chip and confirm dialog"` first, and add a `### Modern Web Guidance` section to the PR.
    - Verify: the web checks; `cd e2e && npm test` with the documents and fit specs updated.
12. [x] **Host template** (new `deploy/launchd/com.career-os.ollama.plist.example`, and an `#[ignore]` test `crates/api/tests/local_smoke.rs`)
    - Verify: `plutil -lint` on the plist. On the host, after the owner OKs it: `brew install ollama`, load the agent, `ollama pull qwen3.5:9b`, then `AI_LOCAL_URL=http://127.0.0.1:11434 cargo test -p career-os-api --test local_smoke -- --ignored --nocapture`.
13. [x] **Docs for 10a**
    - Write ADR-007, mark ADR-002 Superseded, and update `architecture.md`, `trust.md`, `glossary.md` and `.env.example`.
    - PII-scan tracked and untracked files, commit with the noreply identity, and open the PR.

## EVO-10c: bench

14. [ ] **Bench binary** (new `crates/api/src/bin/ai-bench.rs`, `crates/api/src/bench/` with metrics and report)
    - Flags: `--golden`, `--models`, `--tasks`, `--num-ctx`, `--think`.
    - Metrics are listed in the spec. Reports go to `--out` (default `DATA_DIR/bench/reports/`) as Markdown and JSON.
    - Peak RAM comes from `/api/ps`, plus a sampled `ps -o rss` of `ollama` when present.
    - Verify: metric unit tests (F1, accuracy, quote rate, p50 and p95 on fixed numbers).
15. [ ] **Synthetic golden set and CI run** (new `crates/api/bench/golden-synthetic/`: about 5 invented postings, labels, a tiny fact bank)
    - A test runs the bench against a canned provider, so it runs offline in `cargo test` and in CI.
    - Verify: the test asserts every metric is in the JSON report. A PII scan of the new files finds nothing real.
16. [ ] **Owner golden set** (host only, nothing committed)
    - Read the live DB read-only, pick about 30 varied postings, and draft labels into `DATA_DIR/bench/golden/`.
    - The owner reviews and corrects them.
    - Verify: `git status` shows nothing under the repo; the owner signs off.
17. [ ] **Measure and set defaults**
    - Run the bench for each candidate model, with `--num-ctx 8192` and `16384`, and `think` on and off for `job-eval`.
    - Pick `AI_LOCAL_MODEL`, `AI_LOCAL_NUM_CTX` and the `job-eval` `think` value, and update the defaults and the prompt front matter.
    - Put a summary table in the PR, with numbers only and no posting text.
    - Verify: the reports are in `DATA_DIR/bench/reports/`; the Rust checks pass after the default change.

### Addendum: one model per task (owner-approved, 2026-11-30)

The bench may find a different best model for different tasks. The direction is approved; the defaults still come from step 17 on the signed-off golden set.

- **Setting:** `AI_TASK_MODELS="task=model,…"`. A task not listed uses `AI_LOCAL_MODEL`, which stays the only default. An unknown task, a malformed or repeated entry, or a cloud model stops startup.
- **Why an env setting and not prompt front matter:** which model a host can run is a property of the host, prompt files are compiled in, and a model-family prompt override already depends on the model, so the front matter would have to be read before it could be chosen.
- **Routing:** each route is a `(provider, model)` entry, and the local Ollama is the only provider. `AiProvider::model_for(task)` picks the prompt, cache key, audit row and request. One slot covers all local models, so two never run at once. Schema validation, quote checks and the fact-ID gate run outside the provider, so they apply to whatever any provider returns.
- **Swaps:** a batch uses one task, so one model. The two background jobs that call the model start apart: the Google sync (with its doc digests) on whole hours from startup, hourly scoring on the half hour. They stay separate scheduler tasks, because the Gmail and Calendar calls have no timeout, and a shared task or lock would let a stuck sync stop scoring. Interactive calls wait for the slot as before, and never get a substitute model.
- **Status:** a model is "present" when every model some task uses is pulled; otherwise the status names the missing one.
- **Not changed:** the host's `OLLAMA_MAX_LOADED_MODELS` stays 1. Step 17 measures whether two small models fit together and reports it.

## EVO-10b: delete the bridge and its UI

18. [ ] **Rust and CI**
    - Delete `crates/ai-bridge/` and update the workspace `Cargo.toml` and `Cargo.lock`.
    - Remove the `ai-bridge-macos` job and its `CI Gate` input from `.github/workflows/ci.yml`.
    - Remove the `AI_BRIDGE_*` lines from `docker-compose.yml`, and delete `deploy/launchd/com.career-os.ai-bridge.plist.example`.
    - Verify: the Rust checks and `docker compose config -q`.
19. [ ] **Web cleanup**
    - Delete `UsageBar` and `lib/usage.ts`.
    - Replace `AiRoutingSection` with a read-only AI section.
    - Remove the palette entries and the demo usage data, plus the `aiBridge` and `usage` tests and the `ai-usage.json` fixture.
    - Verify: the web checks and `cd e2e && npm test`.
20. [ ] **Docs sweep** (`README.md`, `docs/charter.md`, ADR-001 diagram, `AGENTS.md` repo map, `project/STATE.md`)
    - Verify: `grep -rniE "ai.bridge|AI_BRIDGE|agy|claude5h|prefer_claude" crates web/src deploy docker-compose.yml .env.example .github README.md AGENTS.md docs --exclude-dir=specs` finds only ADR-002, ADR-007 and history.

## Verification (each PR; report exact output)

- Rust: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`
- Web: `cd web && npm run typecheck && npm test && npm run build`
- Scanner: not touched.
- `docker compose config -q`; `cd e2e && npm test`

## Deploy (only when the owner says)

- **10a:**
  - Back up every DB. Cap Docker Desktop's VM at 3 GB.
  - Install Ollama, copy the plist, run `launchctl bootstrap gui/$(id -u) …`, pull the model, and set `AI_LOCAL_URL=http://host.docker.internal:11434` in the live `.env`.
  - Check that the footer chip says ready, then run one tailor.
- **10c:** set the bench-chosen model and context in the live `.env`.
- **10b:** `launchctl bootout` the `com.career-os.ai-bridge` agent, delete its binary, plist and workdir, and remove `AI_BRIDGE_*` from the live `.env`.

## Execution Notes

### EVO-10a deviations from the plan

- **Schemas** are hand-written `prompts/<task>/schema.json` files, sent to Ollama unparsed (`RawValue`) so `reasoning` stays first. utoipa's schema would have needed inlining and does not keep property order. There is no `ai/schema.rs`; a test checks every schema (no `$ref`, `reasoning` first, all required).
- **Fact bank** lives in `ai/facts.rs`. It is refreshed when a tailor run uses it, not on profile reload, so it cannot go stale.
- **No `cited_facts_json` column.** `tailor_runs.grounded_bullets_json` now holds the snapshot of the cited facts.
- **FTS5** table keeps its own copy of the text (no `content=` option).
- **`/api/ai/usage` is gone in 10a**, so the Usage Bar leaves the web in 10a too.
- **README, `docker-compose.yml` and `.env.example`** moved to Ollama in 10a (the plan had parts in 10b): the app stops reading the bridge settings here.
- **Footer chip** shows the state only (`ready`, `busy`, `offline`, `model missing`, `off`). The spec's "N queued" is a count of calls put off in the last 24 hours, not a live queue, so it sits in the chip's popover and in Settings → AI under that name.
- **Web cleanup came early:** the Usage Bar, `lib/usage.ts`, `AiRoutingSection`, their tests and the `ai-usage.json` fixture were removed here, because the types they use are gone. 10b has little web work left.
- **Tailor review UI** is a new `ReviewCard` in the Documents tab, using the existing confirm dialog.
- **No Playwright** (owner instruction): the `unit-2` and `unit-4` e2e specs are updated for the removed tier pickers but **were not run**. CI does not run e2e. The new UI was not checked in a real browser; it is covered by the jsdom tests.
- **Known limit:** "Rescore" and "score pending" still score up to 10 jobs inside one request. On a slow model that can take minutes. If the browser gives up, unfinished jobs stay `pending_scoring` and the hourly run picks them up.
- **Docs check:** Ollama's structured-output and thinking docs confirm `format` (schema) and `think`. They do not promise property order, so `local_smoke` prints whether `reasoning` came first. They also suggest repeating the schema in the prompt; the bench (10c) can measure that.

### Real-model run (2026-11-30)

Ollama 0.40.19, `qwen3.5:9b` (`mlx` runner), M2 with 16 GB, Docker VM 3 GB. Invented "Acme" input only; nothing from the live database.

- **Runner:** `format` is enforced (`enum`, `minimum`, `maximum`, `maxItems`, `maxLength`), and declared property order is kept: `reasoning` came first in 48 of 48 task calls. `think` is honoured: `message.thinking` appears only when it is `true`.
- **All tasks:** 30 of 30 runs were valid on the first reply, with no retry and no cut-off reply. The dealbreaker fired on the one posting that should trigger it (2 of 2), every extracted quote matched, and an instruction planted in a posting never reached a score or a draft.
- **`tailor/v1` edited in place.** It never shipped (PR not merged, no audit rows). Two changes came from the real replies: the closing is exactly "Sincerely," (placeholder sign-offs went from 4 of 6 runs to 0 of 9), and preferences and work authorization stay out of the documents (4 of 6 runs to 1 of 9). A rule to cite every fact used **did not help**: flagged runs went from 5 of 6 to 8 of 9.
- **Tried and reverted:** `text` before `fact_ids` in the schema. Citations got more complete, but 8 of 9 runs were still flagged and preference text came back in more letters.
- **`num_predict` for tailor** went from 2048 to 3072 (a reply used 1,703 of 2,048 tokens on a 21-fact invented input).
- **Harness fix:** `first_try_valid` stayed `true` after a retry for a cut-off reply. It now means one call.
- **Runner quirk, not seen in task calls:** with a short, vague prompt, a `boolean` field sometimes stalls after the colon and spends the whole token budget on nothing visible (with thinking on, 1,500 tokens). A one-value boolean `enum` did in both tries. If it hits `job-score`: one 512-token call, one 1,024-token retry, then `LOCAL_AI_TRUNCATED`. Check this before turning thinking on for `job-score`.

### Waiting on the owner

- Approval to merge #65. EVO-10c (bench and golden set) starts after that: steps 14–17 are pending.
- Wrong-employer drafts and dropped profile lines found by the bench: addressed in `followup-fact-bank.md` (2026-11-30).
- Hold rate and grounding misses: addressed in `followup-grounding.md` (2026-11-30). The earlier note on the tailor hold rate: short per-run fact aliases that Rust maps back to IDs (the model mistypes look-alike IDs), or a warning instead of a hold when a claim is in an offered but uncited fact (changes ADR-007's rule).
