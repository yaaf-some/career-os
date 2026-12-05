# EVO-10 · Local-only AI: Ollama backend, harness, remove the ai-bridge

**Status:** Approved by the owner 2026-11-29 (rev. 3, every proposed answer to Q1–Q11). Implementation differences are listed under Execution Notes in `plan.md`.
**Linear:** JOB-17 (roadmap id `EVO-10`, Track D)
**Source blueprint:** `docs/archive/specs/02-hybrid-ai-litellm.md` (background only; owner decisions override it: no LiteLLM, no bridge, no spend cap)

## Problem

All AI work (hourly triage batch, single score, A–G evaluation, project-doc digest, tailoring) goes to the host `ai-bridge`, which runs the `claude` / `agy` subscription CLIs. The owner is removing the subscriptions. Every call moves to a local model in Ollama on the M2 Mac mini (16 GB, shared with Docker Desktop; Ollama isn't installed yet).

A small model needs a harness around it:

- forced output schemas;
- facts checked against verbatim quotes;
- tailoring limited to the user's own facts;
- small prompts;
- a bench that measures which model and settings actually work.

Today's prompts send up to 24k chars of dossier plus 12k of the job (about 10k tokens), and triage batches 10 jobs per prompt. That is too big for an 8k context.

## Already covered (kept)

| Item | Where |
|---|---|
| Prompt builders, parsers, fence stripping | `ai/mod.rs` `build_*_prompt`, `parse_*_response` |
| Untrusted-text delimiters | `defuse_tailor_delimiters`, `<untrusted_job_description>` |
| Dossier only from user sources, with `source_file` headers | `profile::build_tailoring_dossier` (DATA_DIR profile, app profile, synced project docs) |
| `grounded_bullets` stored per tailor run | `tailor_runs.grounded_bullets_json` (now derived from cited facts) |
| Audit table per user DB | `ai_usage_events`, `record_ai_usage` (ADR-005) |
| Demo / e2e AI | `MockAiProvider` |
| Google write guard on exports | JOB-16 / EVO-2 |
| Deps already in the tree | `utoipa` `ToSchema` (JSON Schema source), `unicode-normalization` (already in `Cargo.lock`), SQLite FTS5 in sqlx's bundled SQLite |

## Goals

### Backend
- **One local backend.** `ai/local.rs` `OllamaProvider` calls Ollama's native `/api/chat`, which carries `format` (JSON schema), `think`, `options.num_ctx`, `options.num_predict` and `done_reason`. See Question 5.
- **No tools.** No `tools` field is sent, and a reply with `tool_calls` is rejected. Ollama listens on loopback only. `:cloud` / `-cloud` model names stop startup.
- **One slot, a queue, a cache, an audit row.**
  - `LOCAL_LLM_CONCURRENCY=1` is a FIFO semaphore shared by every household user.
  - When Ollama is down, batch work gets `Routed::QueuedLocal`. Interactive work gets `503 LOCAL_AI_UNAVAILABLE`, or `503 LOCAL_AI_BUSY` once the slot wait (`60 s`) runs out. Nothing falls back.
  - Cache: exact match, per user, off for tailoring.
  - Audit row: `task`, `model`, `prompt_version`, `think`, latency, tokens, `outcome` (`ok | retry_ok | invalid | truncated | error | cache_hit | queued_local | busy`). No cost.

### Harness
1. **Schema-forced output.** Each task's output type derives `ToSchema`. A small helper turns utoipa's schema into an inlined JSON Schema (no `$ref`) for `format`, so no new dependency is needed (`schemars` is the fallback if Ollama rejects it). A short `reasoning` string is the **first** property: the model says why before it fills fields, which offsets the accuracy cost of a forced schema. Rust then validates with `serde` plus per-task rules (enums, lengths, ID existence).
   - On failure: **one** retry with the validation error appended, then `invalid` and flag.
   - `done_reason == "length"` means truncated: one retry with `num_predict` doubled, capped by the context, then `truncated` and flag. It is never parsed as complete.
2. **Verbatim quotes.** Every extracted posting fact carries `quote`. `ai/quotes.rs` checks the quote is a substring of the posting after NFKC, case-folding and whitespace collapse. A fact without a matching quote is dropped, counted, and flagged in the result. The quote is never repaired.
3. **Tailoring from the user's facts.** The dossier becomes a **fact bank** (below). Tailor output is `{reasoning, resume: {title, sections:[{heading, items:[{fact_ids, text}]}]}, cover_letter: {title, paragraphs:[{fact_ids, text}]}}`, and Rust renders the Markdown. Rust checks:
   - every cited ID exists and was offered in this prompt;
   - every item cites at least one ID;
   - every number, year, `%`/`$` amount and capitalised term in the text appears in the cited facts. The cover letter may also use the target company and title.

   A miss becomes a flag `{doc, item, reason}`. A flagged run creates no Docs; it is saved as a version with its flags, and "Export anyway" uses the JOB-16 guard. This replaces rev. 2's dossier-wide token check.
4. **Small context** (target 8k):
   - `ai/posting.rs` strips boilerplate deterministically. It drops EEO, benefits, about-us, privacy and how-to-apply blocks by heading and keyword lists, removes duplicate lines, and caps the result at 6,000 chars.
   - Facts per job come from FTS5: `bm25` over `profile_facts_fts`, queried with the job title plus the posting's top terms. Top-K (default 25) plus always-on meta facts (years of experience, work authorization, target roles).
   - Budget, checked against Ollama's `prompt_eval_count`: system + schema ≈ 1k, posting ≤ 2k, facts ≤ 2.5k, output ≤ 2k tokens.
   - `AI_LOCAL_NUM_CTX` (default `8192` until the bench says otherwise) is sent per request.
5. **Thinking per task, versioned prompts.** Prompts live in `crates/api/prompts/<task>/v<N>.md`, embedded with `include_str!`. Each has front matter (`version`, `think`, `temperature`, `num_predict`) and may have an optional per-model override `v<N>.<model-family>.md`. `think: false` for `jd-extract`, `job-score` and `doc-digest`. For `job-eval` the bench decides. Changing a prompt means a new version file, never an edit in place.

### Tasks
- **`jd-extract`** (new): `ExtractedJobFacts`, where each fact has a `quote`. EVO-10 defines the schema, prompt, quote check and bench. EVO-11 stores the result and scores from it.
- **`job-score`:** today's triage, **one job per call** (a 10-job batch can't fit 8k), kept until EVO-11 replaces it.
- **`job-eval`, `doc-digest`, `tailor`:** same jobs as today, on the new schemas and budgets.

### Fact bank
- `profile_facts (id, source_file, section, text, kind, updated_at)` plus the FTS5 table `profile_facts_fts`. It is rebuilt whenever the profile or project docs reload.
- A fact is one bullet or sentence under a dossier section.
- `id = "f_" + first 8 hex of sha256(source_file, section, normalized text)`, so it stays stable while the text does.
- Each tailor run stores a snapshot of the facts it cited (`cited_facts_json`), so old versions still show their sources after the profile changes.

### Bench
- **Command:**

  ```
  cargo run -p career-os-api --bin ai-bench -- --golden <dir> --models qwen3.5:9b,gemma4:e4b --tasks jd-extract,job-score,job-eval,tailor --num-ctx 8192 --think auto
  ```

- **Reports per model, task and setting:**
  - valid-JSON rate (first try / after retry), truncation rate;
  - per-field accuracy (enums, numbers) and F1 (skill lists);
  - quote-match rate;
  - for tailor: fact-ID validity and flag rate;
  - p50 / p95 latency, tokens per second;
  - peak RAM from Ollama's `/api/ps` (`size`, `size_vram`) and a sampled `ps -o rss` of the `ollama` process when present.
- **Output:** Markdown + JSON reports go to `DATA_DIR/bench/reports/`. Models and settings are swapped only by flags or config.
- **Golden set:** about 30 real postings. The implementer drafts labels from the owner's DB into `DATA_DIR/bench/golden/` and the owner reviews them. They are never committed.
- **CI:** a synthetic set of about 5 invented postings and a tiny fact bank lives in `crates/api/bench/golden-synthetic/`. CI runs the bench offline against a canned provider, which checks the metric math and the report shape. Real runs are manual on the host.

### Removal (10b)
`crates/ai-bridge`, its plist and macOS CI job, `HostBridgeProvider` and the bridge contract, tiers and routing modes, the Usage Bar and `GET /api/ai/usage`, `AiRoutingSection`, the tier pickers, `AI_BRIDGE_*` / `AI_AGY_*`, and their tests, fixtures and docs. ADR-002 is marked Superseded by ADR-007 (which keeps the no-tools rule).

## Non-Goals

- No agent loop, tools, multi-step chains or semantic cache. No new heavy dependencies: no `schemars` unless needed, no `jsonschema` validator crate (validation is `serde` plus rules).
- The fit rubric, storing `jd-extract` results on `jobs`, and `queued_local` in `jobs.triage_status`: all EVO-11.
- A draft editor and the full draft → review → export flow: EVO-15.
- Remote models, BYOK, fine-tuning, more than one loaded model.

## Owner questions (answers approved)

1. **Fact-ID gate:** a flagged tailor run creates no Docs; "Export anyway" goes through a confirm that lists the flags, under the JOB-16 guard. *Yes.*
2. **`queued_local` job status:** added in EVO-11's single `jobs` rebuild. *Yes.*
3. **Tier columns:** rebuild `evaluations`, `ai_usage_events` and `tailor_runs` (0006 pattern) to allow `'local'` and nullable tailor artifact IDs, keeping old rows. *Yes.*
4. **A–G evaluation:** keep it on the local model; the bench decides thinking on or off. *Yes.*
5. **Native Ollama API instead of the OpenAI-compatible one:** `docs/archive/evolution-2026-12.md` says the app only knows an OpenAI-compatible URL, but `format` schemas, `think`, per-request `num_ctx` and `done_reason` are native features. Ollama also runs on the future Linux box. *Yes, native `/api/chat`.*
6. **Model and context defaults:** the bench picks them. Candidates are `qwen3.5:9b` and `gemma4:e4b`, plus one ~4B model as a floor. 10a ships with `qwen3.5:9b` / `8192`, and 10c changes the defaults if the bench says so. *Yes* (tags checked with `ollama pull`).
7. **Golden set:** the implementer drafts about 30 labels from the live DB into `DATA_DIR/bench/golden/` on the host, the owner reviews them, and they are never committed or sent anywhere. *Yes.*
8. **Triage, one job per call:** slower per job, but it fits 8k and isolates failures. EVO-11 replaces it. *Yes.*
9. **`jd-extract` boundary:** EVO-10 owns the schema, prompt, quote check and bench; EVO-11 owns storage and scoring. *Yes.*
10. **Fact IDs:** content-hash IDs, with the cited facts snapshotted per run. *Yes.*
11. **RAM:** cap Docker Desktop's VM at 3 GB, `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_KEEP_ALIVE=5m`; bench peak RAM decides between 9B and E4B. *Yes.*

## Design notes

- **Seam (`state.rs`):** `AppState::ai_complete<T: TaskOutput>(task, input, job_id, wait) -> Result<Routed<T>, AppError>` runs prompt load → budget → cache → slot → call → validate/retry → audit. It lives on `AppState`, so the cache and audit use that user's DB. EVO-11 calls `ai_complete::<ExtractedJobFacts>(AiTask::JdExtract, …, Wait::Batch)`.
- **Config:**
  - Add `AI_LOCAL_URL` (unset = AI off), `AI_LOCAL_MODEL`, `AI_LOCAL_NUM_CTX`, `AI_LOCAL_TIMEOUT_SECS` (`300`), `LOCAL_LLM_CONCURRENCY`, `AI_LOCAL_SLOT_WAIT_SECS`, `AI_CACHE_TTL_HOURS`, `AI_FACTS_TOP_K`.
  - Remove `AI_BRIDGE_*` and `AI_AGY_DAILY_CALL_LIMIT` (one warning if they are still set).
- **Migration `0011_local_ai.sql`:**
  - the three-table rebuild from Question 3;
  - new columns: `ai_usage_events.task`, `.outcome`, `.prompt_version` and `.think`; `tailor_runs.grounding_flags_json` and `.cited_facts_json`;
  - new tables: `ai_cache`, `profile_facts` and `profile_facts_fts` (FTS5, `content=profile_facts`).

  The first test checks that FTS5 is compiled in.
- **Host:** `deploy/launchd/com.career-os.ollama.plist.example` with `OLLAMA_HOST=127.0.0.1:11434`, `OLLAMA_KEEP_ALIVE=5m`, `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`, and a note that the desktop app uses the same port.
- **Removed UI and API, and what replaces it:**

| Removed | Instead |
|---|---|
| Usage Bar, Claude 5 h / 7 d, `GET /api/ai/usage` | Footer chip "Local AI: ready · busy · offline · N queued" from `GET /api/ai/status` |
| Settings → AI routing | Settings → AI (read-only): model, prompt versions, 24 h calls / invalid / median latency |
| Tier pickers, `tier` in requests and responses | Version lists show model and prompt version |
| Bridge alerts; cost in stats | A "Local AI offline" banner; latency and tokens |
| Tailor dialog "uses deep tier" | The dialog lists flags and offers "Export anyway" |

## Dependencies flagged

- **EVO-11:** builds on the seam, the `jd-extract` schema with quotes, and the bench, and must keep the bench green for its rubric inputs. There is no subscription tier behind it any more.
- **EVO-15:** the cost pill has no cost (show model and duration). The shortlist `403` now only protects the shared slot. Draft → review → export builds on the saved unexported versions, flags, cited-fact snapshots and the export endpoint.
- **EVO-13 / EVO-14:** read `/api/ai/status` and `model`, not usage or tier.

## Acceptance Criteria

- [ ] Fake Ollama receives `format` (an inlined schema whose first property is `reasoning`), `think` per the prompt file, `options.num_ctx`, and no `tools`.
- [ ] A bad first reply leads to one retry carrying the error. A second failure gives `invalid`. `done_reason: "length"` gives one bigger retry, then `truncated`. Each is audited with `prompt_version` and `model`.
- [ ] A quote that isn't in the posting (after NFKC and whitespace folding) drops that fact. Full-width digits and odd spaces still match.
- [ ] Tailor: an unknown fact ID, an item with no ID, or a number or name not in its cited facts is flagged, and fake Drive receives zero calls. Clean output exports. Exporting a flagged version needs the confirm header and creates both Docs once.
- [ ] Boilerplate stripping and FTS5 selection keep the budgeted prompt under `num_ctx` for every synthetic posting, and the right facts rank in the top K for a synthetic job.
- [ ] The slot, queue, 503s, per-user cache and no-`:cloud` rules hold, as in rev. 2.
- [ ] `cargo test` runs the bench offline on the synthetic set with a canned provider, and the report holds every metric. A real run on the host writes a report to `DATA_DIR/bench/reports/`.
- [ ] After 10b: no `ai-bridge` / `AI_BRIDGE` / `agy` / `claude5h` / `prefer_claude` outside history. Full Rust, web and e2e checks pass.

## Docs Impact

- New **ADR-007** "Local-only AI and its harness" (supersedes ADR-002): no tools, no remote models, schema + retry, quotes, fact bank, bench-chosen defaults.
- `docs/architecture.md`, `docs/trust.md` (quote and fact-ID checks, loopback Ollama), `docs/charter.md` principle 3, `docs/glossary.md` (fact bank, quote match, `queued_local`, prompt version), `README.md` (Ollama setup and bench), the `AGENTS.md` repo map, `.env.example`.
