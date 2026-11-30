# ADR-008: Hybrid AI, with a capped frontier route for three owner tasks

- **Status:** Proposed (2026-11-30, EVO-10d). When accepted, it supersedes the local-only backend rule in [ADR-007](ADR-007-local-only-ai.md) and the "AI: Local only" roadmap decision. ADR-007's harness decisions stand. It brings back the lockdown rules of [ADR-002](ADR-002-ai-bridge-cli-isolation.md), updated.
- **Change:** `project/changes/EVO-10d-hybrid-ai/`

## Context

ADR-007 sent every AI call to one local model, because the owner was ending the subscriptions. The harness works, but the models that fit a 16 GB Mac aren't good enough for tailoring, job evaluation or a candidate interview. The owner keeps their own Claude and Google subscriptions and won't pay per token. Those plans are also used for development, so their quota is scarce.

The providers' terms were read on 2026-11-30 (`terms.md` in the change folder). In short:

- Anthropic documents `claude -p` on subscription limits. It also restricts automated access, products built on plan logins and services that route through consumer plans. Own use through a bridge is a grey area.
- Google says that wrapping `agy` inside applications isn't supported on consumer plans, and its terms call third-party tool access a breach.
- Neither allows training a model on its outputs.

## Decision

**Local by default, frontier for three tasks.** Tailoring, job evaluation and the EVO-20 interview may have a frontier route. Extraction, scoring, gates, discovery, planning and digests are local only, and code refuses a frontier route for them.

**Subscription CLIs behind a slim host bridge.** The API picks the route. The bridge runs one CLI per request, with no failover of its own. No API keys, usage credits or AI credits.

**Claude first. Gemini only by the owner's explicit acceptance** of the terms risk, because the terms as written don't allow this use.

**Owner only.** Only the admin's state holds a bridge client, and only a call the admin started may use it. Household users and batch work are always local.

**Quota belongs to development first.** The bridge keeps a persisted daily cap and refuses runs above set shares of the five-hour and weekly windows.

**Local is the floor.** Cap, quota, timeout, bridge trouble, a failed lockdown check or an invalid reply ends in a local run, labelled with its reason. A grounding hold doesn't fall back.

**The same trust boundary.** Frontier replies go through ADR-007's schema, validation, retry, fact-ID and grounding rules.

**No tools, checked on every run.** Claude runs with every tool, MCP server, skill and slash command off, in safe mode, in an empty private workdir, with a short environment allowlist. The one allowed tool is the structured-output one that enforces the schema. The bridge reads the CLI's own `init` report and kills a run that doesn't match. If Gemini is added, its custom agent must be confirmed by `init`, behind a deny hook, deny settings and a tool watchdog.

**Less data out.** Frontier prompts leave out `psych-and-vibe`, and contact details are redacted. Model-training settings are turned off before the first call.

**A ledger, split from the start.** The admin's routed calls are recorded in `DATA_DIR` with a versioned schema and the owner's verdicts. Posting groups reserved for evaluation never become training data. **Nothing derived from a frontier output is ever trained on.**

**Leaving is per task, measured continuously.** Each night, when nothing else uses Ollama, the local model repeats the day's frontier-served tasks in the shadow; its output is never shown or used. A weekly scoreboard compares the two per task. After two counting weeks in a row within the margin, and a pass on the frozen set, the app proposes the move and the owner approves. A new local model or adapter triggers the check at once.

## The way off the subscriptions

The realistic path is **more RAM**, more than fine-tuning on 16 GB. A machine with 32–64 GB runs models of roughly 27–32B parameters, a different class from what fits today. That is the planning estimate; the bench has to confirm it on real hardware.

Fine-tuning (LoRA with MLX) stays useful for **consistency and output format on narrow local tasks**. It isn't expected to close the quality gap on tailoring or evaluation, and it may use only data the terms allow: the owner's own writing and verdicts, and local-model drafts the owner approved or edited. EVO-23 designs it.

## Consequences

**Positive**

- Much better models for the work that matters most, with no new bill.
- One harness and one set of checks for both sides, so they can be compared fairly.
- Nothing stops working when quota runs out or the bridge is down.
- The ledger shows when a task can come back to local.

**Trade-offs and residual risks**

- **ADR-007's promise that prompts, profile facts and job text don't leave the machine no longer holds** for the three tasks. Provider retention applies: Anthropic states 30 days with model training off, 5 years with it on, and longer for safety-flagged content.
- **Account risk.** The Claude use is defensible, not clearly allowed. Gemini, if accepted, is against the consumer terms, and Google can act against more than the AI product.
- A comparison with frontier results is itself grey under both providers' "develop" wording, and a nightly one is routine use. It never trains or tunes anything, and the frozen set is scored only by checks and the owner's labels. Fixed bars are the way to stop reading frontier output.
- The shadow run keeps the host busy most nights. One model fits at a time, so it yields to every real request.
- A bridge, a token, two CLIs that update themselves and some undocumented quota fields come back. Per-run checks fail closed, which shows up as local fallbacks.
- The reserves mean frontier is sometimes unavailable late in a heavy development week.
- The grounding check still compares words, not meaning, whoever writes the draft. **Read a draft before sending it.**
- A ledger of drafts and profile text now sits in plain files on the host, outside the database backups.
