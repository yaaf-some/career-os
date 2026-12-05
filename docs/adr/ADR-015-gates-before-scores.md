# ADR-015 · Gates before scores, and a fit result you can reproduce

**Status:** Accepted · 2026-12-05 · implements EVO-11 (`project/tickets/EVO-11-fit-gates-rubric/`)

## Context

Fit used to be one model call returning a number. Three things were wrong with that, and only the third was
about accuracy.

**It was not reproducible.** The same posting, the same profile, two runs — two scores. Nothing in the result
said which of the inputs had moved, so nobody could tell a real change from sampling noise.

**It could not be explained.** "72" is not an argument. The owner could not see whether the job was dropped
for a reason, scored low because of pay, or scored low because the model had a bad day.

**It put the model in the wrong seat.** In the golden set the model's seniority label disagreed with the title
on several postings, and its level label is the least stable thing it produces. A model is good at reading a
posting and quoting it. It is bad at being the rule.

## Decision

Fit is two stages, and the model is only in the first one.

**1. Extraction (model).** The model reads the posting and returns structured facts, each with a verbatim
quote. A per-field support check in code rejects any claim the posting cannot back. `jd-extract` is
deliberately uncacheable: a cached extraction is a stale quote.

**2. Evaluation (code).** No model, no network, no clock read that is not passed in:

- **Seven hard gates, in a fixed order** — sponsorship, clearance, remote policy, location, dealbreakers,
  level by title, level by years. Unknown never drops. A drop gets no score. The primary rule is the first
  match in table order, and every match is recorded.
- **A four-part rubric** — Stack 35, Scope 25, Growth 20, Comp 20 — computed in **integer hundredths**, each
  part rounded once, summed, then capped. No floats in the arithmetic, because float sums reorder.
- **`ENGINE_VERSION`** — bumped by any change to a rule, a formula or the order. A pinned snapshot test fails
  when results change without it, which is the only thing stopping a silent redefinition of "good job".

Every result is stored with its inputs: the facts row it used, the config hash it ran under, the engine
version, and the reason for each part. Results are append-only; `jobs.fit_id` names the current one.

## Consequences

- **A score can be defended.** Every part carries a code-built reason ("matched 3 of 5, 2 must-haves
  missing"), and every drop names the rule that fired.
- **Tuning is a config change.** Weights, gates, floors and families live in `targeting.yml`. Changing one
  changes the `config_hash`, so old results stay attributable to the settings that produced them.
- **Reproducibility is tested, not claimed.** The suite asserts byte-identical output over 100 shuffles of
  every input list. If a result depends on hash iteration order or on when it ran, that test fails.
- **Extraction costs one call per posting.** That is the price of not caching a quote. The per-task posting
  cap (12,000 characters for `jd-extract`) and the fixed seed bound it.
- **Old results remain readable.** Nothing is rewritten in place, so a verdict given last month still explains
  itself against the engine version that produced it.
- **The UI must show reasons, not just numbers.** A score with no reason is the thing this ADR exists to
  avoid; the fit card is expected to carry the primary rule and the part reasons.

## Alternatives rejected

**One prompt, one score.** What existed. Unreproducible, unexplainable, and the model's weakest output (a
level label) silently decided the result.

**LLM-as-judge with the rubric in the prompt.** Moves the arithmetic into the model, so the same inputs give
different scores, the weights become a suggestion, and every re-score costs money. It also cannot be
snapshot-tested.

**Store the score only.** Cheap, and it makes every drop an accusation with no evidence. The audit trail is
the feature.

## What this does not decide

Which model extracts, how discovery finds postings, or how the owner's verdicts feed back into weights — that
last one is EVO-23, and it will need its own decision about how much a single verdict is allowed to move.
