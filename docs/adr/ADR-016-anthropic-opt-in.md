# ADR-016: Anthropic as an opt-in AI provider

- **Status:** Proposed (2026-12-08). Amends [ADR-007](ADR-007-local-only-ai.md). Nothing in this ADR is implemented until the owner accepts it.
- **Owner:** Yaaf.

## Context

ADR-007 accepted one local backend and no remote fallback. The reason was that job text, the fact bank and drafts should stay on the owner's hardware, and that subscriptions were ending.

The owner now wants two things at once:

1. The local default stays. It is llama.cpp with LFM3-1.7B, and users can point the app at their own local server from the Settings card (ai-settings, PR #207).
2. Anthropic can be turned on by a user who accepts the trade-off, for better quality than a 1.7B model.

These conflict with ADR-007's "no remote model" rule, so this amendment records the change.

## Decision

**Local stays the default.** A new install uses the local provider. Nothing is sent to a remote service until a user turns it on.

**Anthropic is opt-in, per user, from the Settings card.** The user has to:

- choose Anthropic explicitly. It is never chosen automatically, and never because local is down;
- read a warning that says exactly what is sent: the user's fact bank, the CV and cover-letter text that is generated, the posting text being scored, and the prompts that contain them;
- confirm it. The confirmation is stored with a timestamp on that user's settings.

**No silent fallback.** If the chosen provider is down, the work waits or fails, as ADR-007 already says. The app never switches a user from local to Anthropic on its own, and never the reverse.

**Key handling.** The Anthropic API key is never written to git, logs or the audit rows. It is stored as a secret under ADR-013 (onboarding and secrets). The Settings card shows only whether a key is set.

**Model names.** The `:cloud` and `-cloud` rule from ADR-007 still applies to Ollama. Anthropic model names come from a fixed allow-list in code, not from free text.

**Audit.** Each AI call already writes an audit row with the task, model, prompt version, tokens, latency and outcome. The provider name is added to that row, so a user can see which calls went to Anthropic.

**Scope.** This ADR covers the provider and its opt-in only. Prompts, the grounding check, the schema rules and the fact bank stay as ADR-007 defines them. Anthropic output goes through the same checks as local output.

## Consequences

**Positive**

- Users who want better quality can get it without changing the default for everyone.
- The owner's data stays local unless someone decides otherwise.

**Trade-offs and residual risks**

- A user who turns Anthropic on sends their CV facts and job text to a third party. The warning and the per-user confirmation exist for this reason. The app can't undo it.
- Anthropic usage is billed to whoever holds the key.
- Two providers means two behaviours to test. The grounding check and schema tests must run against both.

## Not decided here

- Whether an admin can turn Anthropic on for other household users. Default: no. Each user opts in for themselves.
- Which Anthropic model is the default when the user opts in. Left to a later change, measured with the golden set.

## Implementation (separate PR, after acceptance)

1. Provider module for Anthropic, behind the same `AiProvider` trait, with tests against a fake server.
2. Settings card: provider choice, key entry, the warning, and the per-user confirmation.
3. Audit row carries the provider name.
4. Tests: no fallback between providers, `:cloud` names still refused, the key never appears in logs or audit rows.
