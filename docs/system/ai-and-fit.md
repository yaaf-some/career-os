# Local AI and the fit engine

The local model, its task seam and the code-side fit engine (local AI, the fit engine).

> Code facts here were checked against `crates/api`, `web/` and `scanner/` when this file was split out of `docs/architecture.md`. Index: [README.md](README.md).

## Local AI

See [ADR-007](../adr/ADR-007-local-only-ai.md) and [trust.md](../trust.md) section 4. Code: `crates/api/src/ai/`.

- **One seam:** every call goes through `AppState::ai_complete::<T>` (`engine.rs`): prompt file, cache, slot, model call, validation with one retry, audit row. The cache and audit row are in the caller's database. `local.rs` is the only Ollama client, and holds the slot that all users share. `mock.rs` serves demo mode and tests.
- **Wait policy:** `Wait::Batch` (hourly scoring, doc digests) gets `Routed::QueuedLocal` when the model is down or busy; jobs stay `pending_scoring`, and the `sync_runs` row is `partial`. `Wait::Interactive` gets `503 LOCAL_AI_UNAVAILABLE`, or `503 LOCAL_AI_BUSY` after `AI_LOCAL_SLOT_WAIT_SECS` (180: it must outlast the call holding the slot, which can be the longest task, tailoring). A reply that stays invalid or truncated is a `502` naming `LOCAL_AI_INVALID` or `LOCAL_AI_TRUNCATED`.
- **Tasks:** `job-score` (one job per call), `job-eval` (A–G), `doc-digest`, `tailor`, and `jd-extract` (schema, prompt and quote check only; the fit engine stores its result). Prompts and schemas are in `crates/api/prompts/`. The model only extracts facts: the fit engine (`crates/api/src/fit/`) computes fit in code from those facts: seven ordered hard gates, then a four-part rubric in integer hundredths ([ADR-015](../adr/ADR-015-gates-before-scores.md)). **Nothing calls `fit::assess()` yet:** no route, scheduler or store uses it, and only tests call it (`fit/mod.rs` says so). The fit-engine wiring still in progress adds the daily shortlist cap, shadow wiring and routes.
- **Small context:** `posting.rs` strips boilerplate and caps the posting. `facts.rs` splits the tailoring dossier into facts with stable IDs (`profile_facts` plus an FTS5 index, refreshed when a tailor run uses it) and picks the top `AI_FACTS_TOP_K` for the job. The prompt shows them as `F1`…`Fn`, mapped back to the stable IDs before `grounding.rs` checks the result (`claims.rs` reads its words and numbers).
- **Status:** `GET /api/ai/status` reports whether the model is reachable, installed, loaded and busy, plus the caller's AI calls over the last 24 hours. The footer chip, the offline banner and Settings → AI read it.
- **Storage:** migration `0011_local_ai.sql` allows tier `local`, adds `task`, `outcome`, `prompt_version` and `think` to the audit rows, lets a tailor version exist without Docs, and adds `ai_cache` (purged daily, TTL `AI_CACHE_TTL_HOURS`).

- **Profile & Rescore:** `GET /api/profile/status` reports loaded files, `docs_writable` status, and local project docs metadata. `POST /api/ai/rescore` requeues unarchived jobs outside the pipeline that are waiting for review and, only when asked, those the AI skipped. It never requeues a job you skipped. Scoring drops a result if the description changed while the model was reading it.
