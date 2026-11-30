# ADR-007: Local-only AI and its harness

- **Status:** Accepted (2026-11-29, EVO-10 / JOB-17). Supersedes [ADR-002](ADR-002-ai-bridge-cli-isolation.md).
- **Amended:** 2026-11-30, a stricter tailoring check and per-run fact aliases. A flagged run is still held.
- **Amended:** 2026-11-30, facts keep their heading path, and the check holds one employer's work told as another's.
- **Amended:** 2026-11-30, a task may use its own local model (`AI_TASK_MODELS`). Every model is local, and one call still runs at a time.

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
- Tailoring may only use facts from the user's own **fact bank**, cited by ID. The prompt shows each offered fact under a short alias for that run (`F1`, `F2`, …), which Rust maps back to the stable ID. Every cited ID must have been offered, and the item may only say what its cited facts say: a closed vocabulary, in which each word is in those facts (plural and tense may differ) or on a short list of words that claim nothing, and each number, in digits or words, is in a cited fact. One cited fact must also say all of a clause (split at punctuation, "and", "as", "where" and "while"), and a skill said with a level ("strong", "some") needs one cited fact with both. Each fact keeps the headings above it, which also count as saying its employer's name. A clause put under one employer may not restate only another employer's facts, and in a cover letter the employer named last holds across paragraphs until another is named. A run that fails is saved with its flags and creates no Docs. The user can export it anyway, through the same confirm and Google write guard as any other write.
- Scores are added up in Rust from clamped parts, and a dealbreaker caps the total.

**Small prompts.** Posting boilerplate is stripped before the call. A tailor run gets the facts that full-text search ranks highest for the job, plus the always-included ones. The context size is one setting.

**Versioned prompts.** Prompt files are compiled in, never edited in place, and may have a per-model-family override. Every call writes an audit row to that user's database with the task, model, prompt version, tokens, latency and outcome.

**Cache per user.** An exact repeat of a call is answered from that user's own database. Tailoring is never cached.

**A model per task.** Every task uses `AI_LOCAL_MODEL` unless `AI_TASK_MODELS` gives it another local model. This is a deployment setting, not part of a prompt file: prompts are compiled in, and which model a host can run depends on the host. A prompt's model-family override follows the routed model, so a model named in the prompt would pick the prompt that names the model. All models share the one slot.

**Measured defaults.** The model, context size and thinking setting start as `qwen3.5:9b`, `8192` and off. A bench with a golden set (EVO-10c) decides whether to change them.

## Consequences

**Positive**

- Prompts, profile facts and job text don't leave the machine.
- No subscription, API key, cost tracking or CLI lockdown to maintain.
- Invented employers, dates, metrics and technologies are caught before a Doc exists.

**Trade-offs and residual risks**

- Quality and speed are below the old subscription models. One call at a time means a long queue slows interactive work.
- The grounding check compares words and numbers, not meaning. It misses true parts put together across a clause break, other than one employer's work told as another's, one fact's own words or numbers rearranged ("from 35 minutes to 4 hours"), a qualifier left out ("Python experience" from "Some production: Python"), a lone "one", and a target role claimed as a held one ("As a Principal Engineer, I …"), because the "Target roles" fact is offered to every run. In a set of 28 invented sentences added to a draft, it held 25 before the employer check; the other 3 were a wrong employer, which that check now holds in a profile with a heading per job, swapped numbers and a dropped skill level. **Read a draft before sending it.**
- The first version of the check (EVO-10a) compared only digit runs and capitalised words. A real run on 2026-11-30 passed "using Terraform modules" (taken from the posting, with a Terraform skill cited), "open to discussing hybrid arrangements" (no fact says it) and "shared by eight engineers" (from the posting, a number as a word). The closed vocabulary replaced it the same day. Its own real runs then passed "strong production skills in … Python, and Kafka" over "Some production" facts, and "Most recently, I built …" about an undated project. These led to the skill-level rule and to counting time-order words as free only in a sentence that states a year.
- With `qwen3.5:9b` and `tailor/v2` on invented input (2026-11-30), the check holds 2 of 9 ordinary runs and 2 of 6 runs that ask for invented claims (final check over the saved replies). The drafts it passes stay close to the facts' wording, so a cover letter reads plainly.
- Holding stays strict: a true claim with the wrong citation is held like an invented one. The user exports it by hand.
- A flag can be wrong: any fair paraphrase that brings in a new word is flagged, so the prompt tells the model to reuse the facts' own words.
- Ollama has no authentication. It listens on host loopback only, so any process on the Mac can use it. That is the same trust the app already gives the machine.
- Ollama doesn't document that a schema's property order is kept. Ollama 0.40.19 with `qwen3.5:9b` kept it and enforced the schema. The ignored smoke test (`crates/api/tests/local_smoke.rs`) reports whether `reasoning` came first with the installed model, so check again after an Ollama or model change.
