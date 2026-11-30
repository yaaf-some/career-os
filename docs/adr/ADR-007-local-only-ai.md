# ADR-007: Local-only AI and its harness

- **Status:** Accepted (2026-11-29, EVO-10 / JOB-17). Supersedes [ADR-002](ADR-002-ai-bridge-cli-isolation.md).

## Context

AI work ran on the owner's `claude` and `agy` subscriptions through a host bridge. The owner is ending the subscriptions and wants every call to stay on their own hardware: an Apple Silicon Mac with 16 GB, shared with Docker. A model that fits there is small. It writes weaker JSON than the subscription models, invents details more readily, and has a small context window. The app can't trust its output, so the code around it has to check it.

## Decision

**One local backend.** The API calls Ollama's native `/api/chat` on the host, because `format` (a JSON schema), `think`, per-request `num_ctx` and `done_reason` are native features. There is no fallback to a remote model: if Ollama is down, the work waits or fails. `:cloud` and `-cloud` model names stop startup.

**No tools.** The request never has a `tools` field, and a reply with `tool_calls` is rejected. Job text stays inside its untrusted delimiter. The model can only return text, which Rust parses and checks. This keeps the one rule from ADR-002 that still applies.

**One slot.** `LOCAL_LLM_CONCURRENCY` (default 1) is a first-in, first-out limit inside the provider, so all household users share it. Batch work (hourly scoring, digests) that finds the model down or busy is left for the next run. Work a person started gets `503 LOCAL_AI_UNAVAILABLE` or `503 LOCAL_AI_BUSY`.

**Checked output.**

- Each task sends a hand-written JSON schema. `reasoning` is its first property, so the model says why before it fills in fields.
- Rust validates the reply with `serde` and per-task rules. A bad reply gets one retry that includes the error. A reply cut off at the token limit gets one retry with more room, and is never parsed as complete.
- Facts extracted from a posting carry a verbatim quote. A fact whose quote isn't in the posting is dropped and counted.
- Tailoring may only use facts from the user's own **fact bank**, cited by ID. Every cited ID must have been offered, and every number and name in an item must appear in the facts it cites. A run that fails is saved with its flags and creates no Docs. The user can export it anyway, through the same confirm and Google write guard as any other write.
- Scores are added up in Rust from clamped parts, and a dealbreaker caps the total.

**Small prompts.** Posting boilerplate is stripped before the call. A tailor run gets the facts that full-text search ranks highest for the job, plus the always-included ones. The context size is one setting.

**Versioned prompts.** Prompt files are compiled in, never edited in place, and may have a per-model-family override. Every call writes an audit row to that user's database with the task, model, prompt version, tokens, latency and outcome.

**Cache per user.** An exact repeat of a call is answered from that user's own database. Tailoring is never cached.

**Measured defaults.** The model, context size and thinking setting start as `qwen3.5:9b`, `8192` and off. A bench with a golden set (EVO-10c) decides whether to change them.

## Consequences

**Positive**

- Prompts, profile facts and job text don't leave the machine.
- No subscription, API key, cost tracking or CLI lockdown to maintain.
- Invented employers, dates, metrics and technologies are caught before a Doc exists.

**Trade-offs and residual risks**

- Quality and speed are below the old subscription models. One call at a time means a long queue slows interactive work.
- The grounding check compares numbers and names. It misses a claim made stronger in plain words ("led" for "helped"), a wrong combination of two true facts cited together, a number written as a word ("seven years"), and a name written like an ordinary word at the start of a sentence. A real run passed "using Terraform modules", taken from the posting, because a Terraform skill was cited, and "open to discussing hybrid arrangements", which no fact says. **Read a draft before sending it.**
- With `qwen3.5:9b`, most tailor runs are held (8 of 9 on invented input, 2026-11-30), mostly for a true claim whose fact was not cited. The user exports them by hand until the bench (EVO-10c) finds something better.
- A flag can be wrong: a fair paraphrase that adds a capitalised term is flagged, and the user exports it by hand.
- Ollama has no authentication. It listens on host loopback only, so any process on the Mac can use it. That is the same trust the app already gives the machine.
- Ollama doesn't document that a schema's property order is kept. Ollama 0.40.19 with `qwen3.5:9b` kept it and enforced the schema. The ignored smoke test (`crates/api/tests/local_smoke.rs`) reports whether `reasoning` came first with the installed model, so check again after an Ollama or model change.
