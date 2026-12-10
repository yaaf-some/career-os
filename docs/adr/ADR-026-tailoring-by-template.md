# ADR-026: Tailoring by template and verbatim facts, with no model text

- **Status:** accepted, 2026-12-10
- **Builds on:** ADR-020 (automation decides; every claim cites a fact), ADR-022 (evidence before claims), ADR-023 (documents in the app), ADR-024 (the fact bank)
- **Changes:** ADR-020's table put tailored documents at tier 3 (Claude as operator). The owner's call (2026-12-10): coded rules and templates beat model guesses, and a tailored document must leave no room for a made-up or inflated claim. Tailoring v1 is tier 1 only.

## Context
The send card needs a cover note whose claims the owner can trust without rereading every word against the fact bank. A model that writes prose can upgrade a verb, merge two facts into a bigger one, move a figure from one system to another, or invent a detail; a validator can catch some of that, never all of it. The pieces a cover note needs already exist in code: the extracted requirements with their verbatim quotes, the strip that decides covered, stretch or missing per requirement against the fact bank, and the fact statements the owner wrote and verified.

## Decision
1. **No model writes text that ships.** Every piece of a tailored document is exactly one of:
   - **template text**, written by the owner;
   - **one fact's statement, word for word**, one fact per bullet (no merging, no rewording, no shortening);
   - **a slot value filled by code** from a fixed list (for example the company and the title), or typed by the owner.
   Tailoring makes no Workers AI call and spends no Neurons.
2. **What may be cited.** A fact version is citable only when it is current, `status = 'verified'`, not retired, and its `allowed_uses` share a use with the document kind's list. A cover note accepts `cover` or `cv` (owner, 2026-12-10). Work in progress is never cited as done.
3. **What a bullet may answer.** Only a requirement the strip marks **covered** gets a bullet, citing the facts behind that coverage. **Stretch** items are shown to the owner as near matches and are not written as claims. **Missing** requirements go on a gaps list; code never emits a sentence for them. The strip on the decide card and the cover note use the same matcher, so they cannot disagree.
4. **Selection is code, and fits each job** (owner, 2026-12-10: a good baseline, but not the only thing). Must before nice, in the posting's order, up to a fixed number of bullets; one fact per bullet; a fact cited at most once. For each covered requirement code picks the best citable fact behind it (strongest first: production, then project, then lab; then the most matching tags), and moves to the next best when that fact is already cited. If job matches leave bullets free, an owner-ordered baseline list fills them, marked as baseline rather than as answering a requirement; a baseline fact never pushes out a job match.
5. **Templates are strict, one per role family.** The owner keeps a default template and may add one per role family (ADR-021); code picks by the job's role family and falls back to the default. A template is text with named slots from a fixed list. An unknown slot or an unfilled slot is an error, never an empty string. No conditionals, loops or expressions. Templates are versioned in D1 and edited by the owner; the repository holds only a placeholder example.
6. **The owner's own words.** A paragraph with no source in the app (for example "why this company", until company research exists) is a slot the owner types. Approval is refused while it is empty. No model fills it.
7. **Posting fields are untrusted** even though no model reads them: company and title are stripped of control characters, line breaks and markup and capped in length before they fill a slot.
8. **Owner rules in code.** Scope rules from the owner's own tailoring notes become checks, written here in general terms: a figure stays inside the statement of the fact it belongs to; a fact about one system is never presented as covering another; WIP is never presented as shipped. Rule 1 enforces the first two by construction (verbatim, one fact per bullet). Owner-configured banned phrases are a list in D1, and a draft that contains one is refused.
9. **A final checker, with no override.** After composing, code splits the document back into its pieces and confirms each traces to the template, one cited fact version, or a slot. A draft that fails is not stored.
10. **Drafts are pinned and frozen.** A draft records the template version and each cited fact version. Approving it, and marking the application sent, re-check that every cited version is still current, verified and not retired, and refuse if not (the owner composes again). At Applied the approved draft is frozen, append-only like `fact_versions`.
11. **Scope of v1:** the cover note on the send card. The tailored CV follows the same rules later.

## Consequences
- (+) A claim in a cover note is always one of the owner's verified fact statements, cited by version; a made-up, merged or inflated claim cannot be produced.
- (+) Free to run, deterministic, testable with fixtures; the same input always gives the same draft.
- (−) Notes read as the owner's template plus their fact statements. Fact statements must be written to stand alone as sentences, and the template carries the voice. Better wording means editing the fact or the template, not the draft.
- (−) Facts need the right `allowed_uses` for each document kind; a fact without it is never cited.
- A model may later help in places that ship no text, such as suggesting which facts the owner should write next for a common gap; that needs its own decision.
