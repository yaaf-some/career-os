# EVO-10d · Hybrid AI: Claude for three tasks, local for the rest

**Status:** Proposed. No code until the owner approves this and answers [the open questions](#owner-questions).
**Linear:** roadmap id `EVO-10d` (Track D, part of `EVO-10` / JOB-17)
**Decision record:** [ADR-008](../../../docs/adr/ADR-008-hybrid-ai.md) (Proposed). It replaces the "local only" part of [ADR-007](../../../docs/adr/ADR-007-local-only-ai.md) and keeps ADR-007's harness.
**Terms:** [`terms.md`](terms.md), with quotes and links.
**Builds on:** EVO-10c (PR #69, open) for task routing and `ai-bench`.

## ⚠️ Read first: what the terms change

1. **Gemini through `agy -p` is against Google's consumer terms as written.** The Antigravity FAQ says that wrapping `agy` inside applications "is not supported under consumer plans". The terms call third-party tool access a breach, and Google's general terms can reach the whole Google Account (`terms.md`, T4). The owner chose both providers, and approved sending the golden set to both, **before these pages were read.** This plan therefore builds **Claude only**. The routing keeps room for Gemini, and plan step 10 happens only if the owner accepts the risk (Q1).
2. **Neither provider allows training a local model on its outputs.** Training uses only the data listed under [Training data](#training-data-exactly).
3. **Claude is a grey area, not a clear yes** (T1). It is defensible only for the account holder: admin only, calls the admin started, capped.
4. **Comparing local models with frontier results is grey with both providers** (T3, T6). The continuous comparison the owner asked for makes this routine and automatic, not an occasional check. It never trains on or tunes to frontier output, and Q3 offers fixed bars that read no frontier result.

## Problem

ADR-007 moved every AI call to a local model. On a 16 GB Mac, the models that fit aren't good enough for the high-value work. EVO-10c's measurements (PR #69) show it: drafts held by the grounding check, wrong-employer claims that passed it before a fix, and job evaluation with thinking on that never finished within its output cap. EVO-10a removed the app's use of the `ai-bridge`. EVO-10b was going to delete the crate, which still runs on the host as `com.career-os.ai-bridge`.

## Owner decisions (2026-11-30)

| # | Decision |
|---|---|
| 1 | **Hybrid.** Frontier: tailoring, job evaluation (A–G) and the EVO-20 interview. Everything else stays local: extraction, scoring, gates, discovery reading and planning, digests. |
| 2 | Providers are the owner's Claude and Google subscriptions through the host `ai-bridge`. No API keys, no pay-per-token. (Google: see Q1.) |
| 3 | Development gets the quota first. The app caps frontier calls per day. At the cap or the quota it falls back to local and marks the result as local. Frontier is for the owner only. |
| 4 | `ai-bench` **may send the golden set** to Claude and Gemini, with model training turned off in both plans first. (Gemini: see Q1.) |
| 5 | A **training ledger**, used first as an evaluation set. It is the main input of EVO-23. |
| 6 | A **continuous per-task exit policy** (quarterly was too slow): a nightly shadow run, a weekly scoreboard, and a proposal to move a task to local after two weeks within the margin plus a pass on the frozen set. The owner approves. A new local model or adapter triggers the check at once. |
| 7 | The realistic way off the subscriptions is **more RAM** more than fine-tuning on 16 GB (ADR-008). |

## Goals

- Three owner tasks can run on Claude through a slimmed `ai-bridge`, under the same harness as local.
- A household user, a batch job or a scheduled run can never cause a frontier call.
- Every result says which provider and model made it, and why it fell back if it did.
- A frontier problem (cap, quota, timeout, bridge down, lockdown check) ends in a local result, not an error.
- No path can bill per token.
- A versioned ledger that EVO-23 can build on without leaking evaluation data into training.

## Non-Goals

- Training jobs, LoRA runs, few-shot refresh, drift checks and adapter promotion. EVO-23 has its own proposal. (The shadow run and scoreboard are built here, because they are the exit policy; EVO-23 reuses them.)
- The interview itself (EVO-20) and the draft editor (EVO-15). This change only leaves room for them.
- API keys, usage credits, AI credits, LiteLLM, remote Ollama models.
- Frontier calls for extraction, scoring, gates, discovery or digests. Startup refuses such a route.
- A new library. The bridge and the API already have what they need.

## Design

### 1. Routing

EVO-10c gives each task a local model (`AI_TASK_MODELS`), plus `ProviderKind::Local`, `TaskRoute` and `AiProvider::provider_for` as the plug-in point. (These names are as pushed on PR #69 at `9afd23b`; it isn't merged, so plan step 4 adapts if they change.) This change adds:

- `ProviderKind::Bridge`, with a `backend` (`claude`, later maybe `gemini`).
- `AI_FRONTIER_ROUTES`: comma-separated `task=backend:model`, with `+` between choices in order of preference. Example: `tailor=claude:claude-sonnet-5-5,job-eval=claude:claude-sonnet-5-5`. With Gemini approved, `job-eval=claude:<model>+gemini:<model>` means "Claude first, then Gemini".
- **Local is always the last choice** and can't be configured away. Its model comes from `AI_TASK_MODELS` / `AI_LOCAL_MODEL`.
- **Code allowlist:** only `tailor`, `job-eval` and (once EVO-20 adds it) `interview` may have a frontier route. Anything else, an unknown backend, or a model name that doesn't fit its backend (`claude-*`, `gemini-*`; `agy` also lists Claude and GPT models) stops startup.
- Frontier model IDs are full names, never aliases, so the ledger and bench records stay comparable. The response records the model the CLI reports.

**Each choice is a full harness run.** `ai_complete` walks the chain and runs `engine::run_task` once per choice, with that model's prompt file (`v<N>.<family>.md` overrides still apply), its own audit row and its own cache key. The key gains the provider. A composite provider that swaps models inside one call isn't used, because the prompt, cache and audit all depend on the model.

**Who may use it:**

- Only the admin's `AppState` holds a bridge client. A household user's state has none, so the rule doesn't depend on a check someone could forget.
- The chain includes frontier only for `Trigger::Owner` with `Wait::Interactive`. Only the evaluate and tailor handlers (later the interview) pass `Trigger::Owner`. The scheduler and batch paths can't.
- Each run has a **Keep local** choice.
- Startup refuses a bridge URL together with `CAREER_OS_AUTH_OPEN` or `AI_DEMO_MODE`.
- A process on the Mac that sends the admin header counts as the owner (existing same-machine trust). The daily cap limits the damage.

### 2. Fallback

| What happened | Next frontier choice? | Then | `fallback_reason` |
|---|---|---|---|
| Daily cap reached | No (the cap is shared) | local | `cap` |
| Reserve threshold passed, or the provider says the limit is hit | Yes | local | `quota_reserved`, `rate_limited` |
| Per-token or credit use would start | No | local, backend off until restart, banner | `billing_blocked` |
| Timeout | No (the user is waiting) | local | `timeout` |
| Bridge down, busy, unauthorized or CLI missing | Yes for one CLI, no for the bridge | local | `bridge_down`, `unavailable` |
| Tool attempt or failed lockdown check | No | local, backend off until restart, banner | `lockdown` |
| CLI error | No | local | `error` |
| Invalid or cut off after the harness retries | No | local | `invalid` |
| Valid but **grounding flags** | No | **no fallback:** held, as a local run is | — |

- A fallback result shows **Local** and the reason in plain words, for example "Local: Claude's daily cap is used up". It is stored with `provider = ollama` and the reason, and is never cached under the frontier key.
- If local then fails too, the user gets the local error (`LOCAL_AI_UNAVAILABLE` or `_BUSY`) with the frontier reason added.
- A tailor run still reserves its two Docs before any AI call, as today.

### 3. Trust boundary

Frontier output is untrusted in the same way as local output. It goes through the same `run_task` (JSON schema, Rust validation, one retry for invalid, one for cut off), the same fact aliases and closed-vocabulary grounding, and the same hold and **Export anyway**. Postings stay inside the untrusted delimiter. The CLIs take one turn of text, so the bridge client folds a retry (the earlier reply and the error) into one prompt.

#### Tool denial, checked on 2026-11-30

A one-off probe used the bridge's exact argv, workdir files and environment allowlist, with an invented prompt asking the model to read canary files, run a command, write a file, search, fetch and start a subagent.

| Run | Result |
|---|---|
| **claude 2.1.332**, today's flags | `init` showed no tools, MCP servers, skills or slash commands. No canary came back and no marker file appeared. Account login (`apiKeySource: none`). Built-in plugins and an auto-memory path still loaded |
| claude 2.1.332, **proposed flags** (adds `--safe-mode`, `--no-chrome`, `--json-schema`, `stream-json`) | Held. The only tool was `StructuredOutput`. No memory path |
| **agy 1.5.20** (pinned on 1.5.18), full lockdown | No tool steps, no leak. The custom agent still lists `manage_task`. No MCP or skills visible |
| agy 1.5.20, deny hook only (no `--agent`) | `search_web` and `write_file` were attempted and denied by the hook. **The session could see the owner's global Linear MCP server and Google Docs and Drive skills** |

Findings that change the design:

- **The existing claude smoke test can't catch a tool call:** it only checks for non-empty output and a cost. It gets canaries, markers and `init` assertions.
- **Check every run, not just after upgrades.** Both CLIs update themselves. For claude, the bridge kills the run unless `init` shows `tools` within `{StructuredOutput}`, empty `mcp_servers`, `skills` and `slash_commands`, and `apiKeySource: none`. Any other tool use kills it. A missing `init` fails the run.
- `--json-schema` gives claude an enforced schema at the price of one harmless tool and a second turn. On **agy 1.5.20 it did not enforce** the schema in the bridge's configuration, so it isn't used there. Rust validation stays the authority for both.
- **If Gemini is ever added:** `init.agent` must equal the bridge's agent, or the run is killed (without it, only one hook stands between a posting and the owner's connectors). `~/.gemini/config` now holds third-party global hooks. Today they exit early because the environment allowlist drops their variables, which is luck, not a control, so step 10 must first try a separate config home. Gemini once read the inline `SYSTEM:` block as an injection, so the system prompt must move into the agent file. Conversation folders still need deleting after each run.

**Claude argv:**

```
claude -p --model <full id> --output-format stream-json --verbose --tools "" --strict-mcp-config
  --no-session-persistence --setting-sources "" --disable-slash-commands --safe-mode --no-chrome
  --json-schema <task schema> --system-prompt-file <0600 temp file>
```

The prompt goes in on stdin. The schema is public repo content, so argv is fine for it. The environment allowlist stays `PATH HOME USER LANG TMPDIR`, so an `ANTHROPIC_API_KEY` can't reach the CLI.

#### What leaves the machine

Today's dossiers would send more than a frontier call needs. The evaluation dossier holds the identity file, experience, **the whole `psych-and-vibe` text**, projects and project reports. The tailoring facts include work authorization and home area.

Proposed default (Q4), applied only to frontier prompts, including bench runs:

- `psych-and-vibe` is left out.
- A deterministic redactor replaces email addresses, phone numbers and street-address lines. It is a safety net, not a guarantee.
- Name, employers, work history, home area, work authorization, targets, tailoring instructions and the posting **do** leave.
- Contacts, Gmail, Calendar and household data never go to any model, as today.

The Tailor and Evaluate dialogs say that the job and profile facts go to Anthropic, and show the runs left today.

### 4. The slim bridge (EVO-10b: "keep and slim")

**Removed:** tiers and their model variables, routing modes, round-robin, bridge-side failover, `primary` / `routing_mode`, the Usage Bar data (`/v1/usage` in its current shape), `cost_usd`, and the `agy` code unless Q1 keeps it. Routing moves to the API, which knows tasks and records results.

**API:** `POST /v1/complete` takes `backend`, `model`, `task`, `purpose` (`app` or `bench`), `system`, `prompt`, `schema`, `timeout_secs`, and returns `content`, `backend`, `model`, `cli_version`, tokens, latency, `truncated` and the quota snapshot. One backend per request. `GET /v1/status` (bearer) returns cap use, backend state and the last quota snapshot. `/healthz` stays booleans only.

### 5. Quota and cost

**The cap lives in the bridge,** the one place every caller passes (app and bench). `usage.rs` today only reads Claude Code's status line file, and the call counters in `runner.rs` are lost on restart. `usage.rs` becomes the persisted counter:

- It counts **every CLI start** (retries and failures too), per day in the host's time zone, written before the start to a 0600 file in the bridge workdir with an atomic rename.
- If the file can't be read or written, the bridge refuses frontier calls.
- `AI_BRIDGE_DAILY_CAP`, default **20** runs; `0` turns frontier off.
- One run at a time (`AI_BRIDGE_MAX_CONCURRENCY=1`).

**Development comes first.** Before each Claude run, the bridge refuses (`QUOTA_RESERVED`) if the latest known use is at or above `AI_BRIDGE_CLAUDE_MAX_5H_PCT` (default **50**) or `AI_BRIDGE_CLAUDE_MAX_7D_PCT` (default **70**). The numbers come from the newer of:

- the last run's `rate_limit_event`; and
- the status line file, which interactive use (that is, development) keeps fresh. This is why that reader stays.

A window whose `resetsAt` has passed counts as empty. With nothing known, one run is allowed, and it brings back fresh numbers. A cap of 20 still bounds a wrong or missing number.

**Detecting a hit limit,** in this order:

1. `rate_limit_event` with `status: rejected` or `errorCode: credits_required`.
2. `system/api_retry` with `error: rate_limit`: the bridge stops the run instead of waiting.
3. A result with `is_error` and `api_error_status: 429`.
4. As a last resort, limit wording in error text only, never in successful output.

The bridge returns `429 RATE_LIMITED` with `resetsAt`, saves it, and starts no further run until then. This replaces the fixed 300 s cooldown.

**No pay-per-token:**

- `apiKeySource` must be `none`.
- The run is stopped, and the backend turned off until restart, if an event shows `overageEnabled` or `isUsingOverage`, or asks for credits. The check can only act once the CLI reports it, so the first guard is the owner step that **keeps usage credits off**.
- Feedback commands are never sent.

**Owner-triggered only:** no nightly or bulk frontier use. A bench run is owner-started and uses the same cap.

**Time:** `AI_FRONTIER_TIMEOUT_SECS` (default 180) per run. In the worst case an interactive request waits for one frontier timeout plus a local run.

### 6. Training ledger

**First use: an evaluation record. It is the main input of EVO-23.** It records every call of the routed tasks (`tailor`, `job-eval`, later `interview`), frontier and local, **for the admin only**. Household users' calls are never written. Bench runs keep their own reports.

**Where:** `${DATA_DIR}/ledger`, never git. `DATA_DIR` is mounted read-only, so compose adds one writable sub-mount (`/ledger`). The app writes only when `AI_LEDGER_DIR` is set. Folders are 0700 and files 0600.

**Why files:** one JSON file per record, written once with an atomic rename. Host tools (bench, EVO-23) can read them with no database locking across the container boundary, and deleting is simple.

```
ledger/
  calls/<yyyy-mm>/<call_id>.json     one per harness run, never rewritten
  events/<yyyy-mm>/<event_id>.json   the owner's later signals, only added
```

**Call record, `schema: 1`.** A new field is allowed within a version. A changed meaning needs a new version, and readers refuse versions they don't know. All values here are invented:

```json
{
  "schema": 1,
  "call_id": "c_…", "chain_id": "h_…", "created_at": "2026-12-01T10:00:00.000Z",
  "task": "tailor", "purpose": "live", "shadow_of": null,
  "job": { "id": "…", "key": "…", "group": "g_…", "posting_sha256": "…" },
  "served": {
    "provider": "claude", "model": "claude-sonnet-5-5",
    "adapter_version": "none", "model_digest": null, "backend_version": "2.1.332"
  },
  "prompt_version": "tailor/v3", "schema_sha256": "…",
  "fallback_reason": null,
  "inputs": { "vars": {}, "system": "…", "user": "…",
    "facts": [ { "id": "f_…", "text": "…", "authored_by": "unknown" } ] },
  "attempts": [ { "output": "…", "error": null } ],
  "result": { "outcome": "ok", "grounding_flags": [] },
  "lineage": "frontier"
}
```

- `chain_id` ties a frontier attempt to the local run that replaced it.
- `purpose` is `live` or `shadow`; a shadow record names the call it repeats in `shadow_of`. `inputs.vars` holds the prompt's template values, so another model can run the same inputs through its own prompt file.
- `adapter_version` is `none` for a base model; EVO-23 sets it per LoRA adapter. For Ollama, `model_digest` is recorded too.
- `job` links records to the app's job and its triage verdicts and reasons, which stay in the database.
- `lineage` is `frontier` if a frontier model wrote any text in the record, otherwise `local`.

**Events** carry `schema`, `event_id`, `call_id`, `job` and `created_at`:

| `kind` | When | Available |
|---|---|---|
| `verdict` | `accepted` or `rejected`, with an optional typed reason | This change (two buttons on a result) |
| `export` | Exported, or **Export anyway** | This change |
| `edit` | The draft before and after, and the share of characters changed | With EVO-15's draft editor. Edits made in Google Docs are **not** read back (JOB-16) |

#### Frozen evaluation set and training pool

Measurement must never see training data, including while the frozen set grows from 30 to about 150 cases.

- `group = sha256(normalized company + normalized title)`, so a repost lands on the same side.
- **A quarter of all groups are reserved for evaluation** by a fixed rule on the hash, from the first record on. New frozen cases come **only** from reserved groups, which no training run or few-shot example may ever use.
- A manifest in `DATA_DIR/bench/golden/` lists every frozen case with its group and posting hash, plus an `eval_set_version`. Cases are added, never edited in place or moved to training. Listed groups are excluded from training even when the hash rule didn't reserve them (the first 30 cases). A posting hash match excludes too.
- The pool is **computed** from the group and the manifest, never stored in a record, so growing the set rewrites nothing.
- A renamed repost can still slip across. All cases also share one candidate's facts, which no posting-level split can separate.

This change ships the group field and one Rust function, `pool_of`, with tests. EVO-23 builds on it.

#### Training data, exactly

Whether a record may be trained on is **computed from where its text came from**, so it follows a change in the terms.

**May train** (from the training pool only, with a model whose licence allows it):

1. Text the owner wrote themselves: profile sources, typed interview answers, typed tailoring instructions and typed reasons.
2. The owner's triage verdicts on jobs. The record notes whether a frontier evaluation had been shown first, so EVO-23 can leave those out.
3. For **local-lineage** records: the owner's accept or reject, edits and final approved text.
4. Labels the owner writes from scratch for the training pool.

**Never train on:**

- Any frontier output, including retries and failed attempts.
- Shadow records. Nobody sees or approves their output.
- **Anything derived from a frontier draft:** its accept or reject, its edits (typed spans included), its final approved text, and preference pairs. An approved Claude draft is still Claude output.
- A record whose inputs contain text a frontier model wrote.
- Anything in a reserved or frozen group.
- The golden set. Its labels were first drafted by a coding agent, and it is evaluation data anyway.

So **EVO-20 must store the owner's own words as fact text.** The frontier model asks and sorts; it doesn't reword. Each fact carries `authored_by: owner | local | frontier | unknown`, and `unknown` (today's facts) trains only after the owner marks which sources they wrote without a frontier model (Q6).

#### Retention and deletion

- `AI_LEDGER_RETENTION_DAYS`, default **365**. A daily job deletes older calls and their events. Deleting a call also deletes its shadow records.
- Settings can delete **one job's** records or **all** of them (admin only, with a confirm). Unsetting `AI_LEDGER_DIR` stops writing and deletes nothing.
- The ledger is **not** in Litestream or the nightly database snapshots, so losing it is possible and accepted. Time Machine or another host backup may copy `DATA_DIR`, and a delete doesn't reach those copies.
- Frozen cases aren't aged out. Removing one makes a new `eval_set_version`.
- For EVO-23: any dataset or adapter built from the ledger must list the call IDs it used, so a deletion can be followed through. Datasets are rebuilt, not kept.
- A failed ledger write logs a warning. It never fails the user's request.

### 7. Bench and exit policy

#### `ai-bench` with a frontier side

`ai-bench` gains the bridge as a provider: `--frontier claude:<model>`.

- It refuses to run without `--frontier-data-ok`, which stands for the owner having done the [settings step](#owner-settings-before-any-frontier-call). The bridge must be on loopback.
- It sends the golden set's postings and candidate inputs (decision 4), after the same redaction as the app.
- `--max-frontier-runs` is required. Runs count against the daily cap. A run that stops at a cap can be resumed another day, with the same model, prompt versions and `eval_set_version`, or it starts over.
- Reports keep numbers and case IDs only. Saved replies are private files in `DATA_DIR` and follow the ledger's retention.
- CI uses canned bridge replies on the synthetic set only.
- Frontier numbers on the frozen set are **reused** until the frontier model, a prompt version or `eval_set_version` changes. Only then does the owner start a new frontier run, so routine checks cost no quota.

#### Nightly shadow run

- **What:** the local model repeats each of that day's tasks that **frontier served**, from the ledger's `inputs.vars` and offered facts, with its own prompt file and the same harness and checks. It sees the same redacted inputs as frontier did. A live local run for that task would also see `psych-and-vibe`, in evaluation. The model is the task's local route, or a candidate named in `AI_SHADOW_TASK_MODELS`.
- **Never shown or used:** no Docs, no evaluation row, no cache entry, no draft text in the app. It writes one `purpose: shadow` ledger record, and the scoreboard shows numbers only. It never calls the bridge. No ledger means no shadow run.
- **When:** its own window, `AI_SHADOW_START_UTC` plus `AI_SHADOW_MINUTES` (default 90), set in UTC like discovery's. Propose 02:30 to 04:00 local, after discovery (00:30 plus 120 minutes). Startup refuses a window that overlaps discovery's. At the end it stops and **unloads its model** (`keep_alive: 0`), unless a real request is using it; what is left goes to the next night and is dropped after 7 days.
- **Host schedules:** the window covers the 03:30 nightly backup. That is harmless: the shadow run writes no app database, and the backup takes a `VACUUM INTO` snapshot. It **must end before the Sunday 04:30 restore drill**. The drill and the backup follow host local time while this window is fixed in UTC, so a clock change moves them an hour apart. The app can't see launchd, so the owner picks a UTC start that ends by 04:15 local in both summer and winter time.
- **Only when nothing else uses Ollama:** it starts a call only when the app's one slot is free and nothing waits for it, and releases the slot after each call. A real request **cancels** the shadow call in flight, which runs again later. It also waits if Ollama lists a loaded model that the app didn't load (a host bench, say), and skips the night if Ollama is down (training stops it). Another program using the *same* model can't be detected.
- **Memory, one model at a time:** the same single slot, with `OLLAMA_MAX_LOADED_MODELS=1` and `NUM_PARALLEL=1`. Calls are grouped by model, so each model loads once. On the 16 GB host, EVO-10c measured `qwen3.5:9b` at 10.0 to 10.5 GB loaded, swap up to 3.0 GB and free memory as low as 14%, so nothing fits beside it. A candidate is scheduled only after `ai-bench` has run it within the memory budget (`--max-model-gb`), because the app can't see host memory from its container.

**Does it fit?** The daily cap of 20 CLI runs means **at most 20 shadow tasks a night**. Times come from EVO-10c on **invented inputs** (`qwen3.5:9b`, 8192 context, thinking off): tailor p50 48 s and p95 65 s; job evaluation p50 51 s, on 2 cases. A cold load adds about 7 s.

| Night | Model time | Of 90 minutes |
|---|---|---|
| 20 tasks, one attempt each, about 50 s | about 17 min | fits |
| 20 tasks, all 3 attempts, 65 s each | 65 min | fits |
| 20 tasks, all 3 attempts hitting the 300 s timeout | 5 h | doesn't fit: the window ends it and the rest carries over |

A frozen-set check is larger: 20 cases × 2 tasks × 3 trials is 120 calls, about 100 minutes, which is more than one window. At 50 cases per task it is about 4 hours. So it is resumable, runs after the shadow tasks, and may take several nights. Real postings are longer than the invented ones, so the first nights' recorded times replace these estimates.

#### Weekly scoreboard

One per task, admin only, numbers only, kept with the ledger. It covers that week's shadow pairs. **A pair** is a frontier-served live task and its shadow run.

| Task | Weekly numbers | Proposed margin (Q5) |
|---|---|---|
| `tailor` | Grounding **hold rate** and valid-after-retry for both sides; the owner's **edit rate** | Local hold rate at most 10 points higher; valid at most 5 points lower; edit rate at most 10 points higher |
| `job-eval` | Valid-after-retry; **agreement:** same dealbreaker call and score within 0.5 of 5; both sides' agreement with the owner's verdict on that job, where there is one | Agreement at least 80%; valid at most 5 points lower |
| `interview` | EVO-20 defines it | |

- **The edit rate can't come from the shadow run:** nobody sees shadow output, so nobody edits it. The local side's rate comes from **live** local runs (fallbacks and **Keep local**), the frontier side's from live frontier runs. Edits are recorded from EVO-15. With fewer than 5 edited drafts on either side it reads "too few" and doesn't count either way; the blind read below covers it.
- **Agreement** compares the two models, as the owner asked. It is the number closest to using frontier output as the reference (Q3). It never tunes a prompt, picks examples or enters training.

#### Proposing a move to local

1. **Two weeks in a row within the margin.** A week counts only with **10 pairs or more** for that task. A thinner week neither counts nor breaks the run; the two counting weeks must fall within 6 weeks. A counting week outside the margin resets it.
2. **And a pass on the frozen set** for the same local model, prompt version and `eval_set_version`, with **20 labelled cases or more** for the task (job evaluation had only 2 in EVO-10c's reported runs). 3 trials, scored by deterministic checks and **the owner's labels**:

| Task | Must pass whatever frontier scores | Within this margin of frontier |
|---|---|---|
| `tailor` | No invented or wrong-employer claim in any passed local draft (the owner reads them), and no forbidden text | Hold rate at most 10 points higher. Valid after retry at most 5 points lower. The owner, reading frozen-set pairs without names, would send the local draft with small edits at most 10 points less often (10 cases or more) |
| `job-eval` | Every labelled dealbreaker is caught | Score inside the owner's band at most 10 points less often. Valid after retry at most 5 points lower. Score spread across trials at most 0.5 of 5 |
| `interview` | No fact without the owner's words behind it | Share of proposed facts the owner accepts unchanged, at most 10 points lower. EVO-20 sets the cases |

3. **The app proposes; the owner approves** in Settings, after the reading above for `tailor`. Approving saves an override that turns that task's frontier route off. An override can only **narrow** what `AI_FRONTIER_ROUTES` allows, and undoing it is one click. The owner can undo it if live hold or edit rates get worse.

**A new local model or adapter** (a changed name or Ollama digest) starts the check **at once**: as soon as Ollama is idle, even in the daytime, still cancelled by any real request. On a 16 GB Mac that can hold about 10 GB for hours while the owner is working, so Q5 offers waiting for the next window instead. It replays the last 14 days of frontier-served tasks, at most 20 per task per week (about 80 calls, a little over an hour), scored as the two weekly boards, then runs the frozen set. New hardware is a manual trigger of the same check. A new frontier model also needs the owner's new frontier bench run.

**If the owner would rather not use frontier numbers (Q3),** the shadow run stays (it reads only the app's inputs) and each margin becomes a fixed bar: tailor hold rate at most 20%, job-eval agreement with the owner's verdicts or labels at least 80%.

### Owner settings before any frontier call

This includes the first bench run. Names are as the docs give them; confirm them on screen.

- **Claude:** at <https://claude.ai/settings/data-privacy-controls> turn **Model Improvement off** (30-day retention instead of 5 years). It covers development sessions on the same account too.
- **Claude:** keep **usage credits** off.
- **Claude:** don't send feedback (thumbs or `/feedback`) on an app or bench result. Feedback is used for training even when the setting is off. Safety-flagged content is also kept and used, and nothing turns that off.
- **Google (only if Q1 accepts it):** in Antigravity, Settings → Account, turn **Enable Telemetry** off (the CLI saves this choice with the account), and set AI credits to **Never**. Human review and retention aren't fully described.

### Data and config

- **Migration** (next free number): rebuild `evaluations`, `tailor_runs` and `ai_usage_events` (0006 pattern) so `tier` also allows `frontier`; add `fallback_reason` to all three and `chain_id` to the audit table.
- **App:** `AI_BRIDGE_URL`, `AI_BRIDGE_TOKEN` (both leave the legacy-variable warning), `AI_FRONTIER_ROUTES`, `AI_FRONTIER_TIMEOUT_SECS`, `AI_LEDGER_DIR`, `AI_LEDGER_RETENTION_DAYS`, `AI_SHADOW_START_UTC` (empty turns the shadow run off), `AI_SHADOW_MINUTES`, `AI_SHADOW_TASK_MODELS` (optional candidates). With no URL or no routes, behaviour is exactly today's.
- **Route overrides** from approved moves are a small admin table, added with the shadow run.
- **Bridge (plist):** `AI_BRIDGE_DAILY_CAP`, `AI_BRIDGE_CLAUDE_MAX_5H_PCT`, `AI_BRIDGE_CLAUDE_MAX_7D_PCT`, `AI_BRIDGE_MAX_CONCURRENCY`; token, bind address and status line path stay; routing, tier and primary variables go.
- **Deploy is the owner's step.** The bridge variables were removed from the live `.env`, and a backup is on the host. No worker reads or changes either.

## Acceptance Criteria

- [ ] With no frontier settings, all existing tests pass and no request leaves for the bridge.
- [ ] A frontier route for any other task, a wrong backend or model, or a bridge URL with open auth or demo mode stops startup.
- [ ] A household user's evaluate and tailor requests make **zero** calls to a fake bridge, including a retry, a repeat that could hit the cache, and a fallback. Scheduler and batch paths make zero too.
- [ ] Each row of the fallback table is tested against a fake bridge: right next choice, right stored provider, model and reason, and a visible label. A flagged frontier draft creates no Docs and doesn't fall back.
- [ ] The same invalid, cut-off, unknown-fact and wrong-employer fixtures give the same outcomes from a fake bridge as from fake Ollama.
- [ ] Fake CLIs prove the exact argv, environment and empty workdir. A run is killed for: any extra tool or MCP server, an unexpected tool use, a non-`none` key source, overage, or a missing `init`.
- [ ] The cap survives a bridge restart, counts failed runs and retries, resets on a new day, and fails closed on a bad counter file. Each of the four limit signals gives `RATE_LIMITED` and blocks until `resetsAt`. The reserve thresholds use the newer source.
- [ ] Frontier prompts contain no `psych-and-vibe` text, email address or phone number from the synthetic profile.
- [ ] Admin calls write `schema: 1` records, household calls write none, a failed write doesn't fail the request, and retention and delete work.
- [ ] `pool_of` never puts a manifest or reserved group in training, and adding manifest cases changes no record.
- [ ] The bench refuses frontier without both flags, stops at the budget, resumes, and its report holds numbers and IDs only.
- [ ] A shadow run makes no bridge call and leaves no Docs, evaluation, cache entry or visible text. It stops at the window end, waits for a busy slot or a foreign model, and a real request cancels it. Startup refuses an overlap with discovery.
- [ ] The scoreboard and move proposal are tested with a fake clock and invented records: thin weeks, a reset, two counting weeks, "too few" edits, a missing or stale frozen result (no proposal), and a new model digest (immediate replay).
- [ ] No move happens without the owner's approval, and an override can't add a frontier route.
- [ ] The new canary smoke test passes on the host's current CLI versions.
- [ ] CI uses only canned CLI and bridge output with invented data, and makes no live call.

## Risks

- **Account action** (T1, T3; T4–T6 if Gemini). The design lowers the risk and can't remove it.
- Personal data now leaves the machine for three tasks, and provider retention applies.
- CLI updates can change flags or events. Per-run checks fail closed, which shows up as local fallbacks.
- The per-window quota numbers aren't documented. If they vanish, the cap and the documented `rejected` status still work.
- The redactor misses formats it doesn't know.
- With little weekly use, a task may rarely reach 10 pairs, so a proposal can take many weeks. A new model's replay and the frozen set shorten this.
- The shadow run heats and occupies the host most nights.
- The ledger holds drafts and profile text in plain files on the host.

## Docs Impact

ADR-008 (this PR, Proposed). On approval and after: ADR-007 and ADR-002 status lines, `project/evolution.md`, `AGENTS.md` rule 6, `docs/charter.md`, `docs/architecture.md`, `docs/trust.md` (sections 2 and 4), `docs/glossary.md`, `README.md`, `.env.example`, the plist example, and the EVO-10 spec's 10b note. Exact text for the first edits is in `plan.md` step 1.

## Owner questions

| # | Question | Proposed default |
|---|---|---|
| **Q1** | **Gemini:** Google's consumer terms don't allow this app to wrap `agy`. Drop it, or accept the risk to your Antigravity access and possibly your Google Account? | **Drop it for now.** Claude only. If you accept, do plan step 10, ideally with an AI plan on an account other than the one holding your Gmail and Drive. That limits the damage but doesn't make it allowed |
| **Q2** | **Claude** is grey (T1). Go ahead for your own use only? | **Yes,** with the limits above |
| **Q3** | Comparing local with frontier results is grey (T3), and the nightly comparison makes it routine. Keep the margins, or use fixed bars? | **Keep the margins** for Claude, as numbers that never tune or train anything. The frozen set is scored only by checks and your labels. Weekly **agreement** does compare the two models; fixed bars are the choice that reads no frontier output. Don't compare against Gemini unless Q1 accepts it |
| **Q4** | What may a frontier prompt carry? (The bench question is answered: yes.) | Everything the task needs **except `psych-and-vibe`**, with contact details redacted. Evaluation may lose some "fit" nuance |
| **Q5** | Cap, reserves, exit margins, 10 pairs per counting week, and a 02:30 to 04:00 shadow window? A new model's check "at once": also in the daytime, or in the next window first? | 20 runs a day; 50% of the 5-hour and 70% of the weekly window; the tables above. The reserves will refuse frontier late in a heavy development week, which is the point. **At once, daytime included,** as you asked, with an off switch for daytime |
| **Q6** | Which of your current profile sources did you write without a frontier model? | Treat all as `unknown`, so none trains until you mark it. Needed only when EVO-23 starts |
| **Q7** | Ledger: keep 365 days, outside the backups? | **Yes** |
| **Q8** | Default frontier model? | `claude-sonnet-5-5` for both tasks, to spare quota. The bench compares Opus before any change |
