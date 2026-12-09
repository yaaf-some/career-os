# ADR-021: A customer-facing role family, with signals extracted by code

- **Status:** accepted, 2026-12-09
- **Builds on:** ADR-015 (gates before scores), ADR-020 (automation first)

## Context
The search covered platform, DevOps and SRE roles, with a few customer-facing titles in a secondary list. A real application to a developer-tools vendor showed what that family asks for beyond engineering skill: proof-of-concept work, demos and presentations, written communication, onboarding customers, and agent-runbook experience. The scanner had no concept of these, so they were invisible in scoring, and nothing told us how often the market asks for them.

## Decision
1. **Add `role_family` as an axis:** `platform` (today's families) and `customer_facing`. Customer-facing is an ordered set of sub-families, ranked by reachability at an early-career level, starting with implementation and onboarding engineers and technical support (tier 2 and 3), then solutions and customer engineers at developer-tools companies, then forward deployed engineers, then developer advocates. The ranking is a hypothesis; the market research digest owns the evidence and the ranking is revised when it changes.
2. **Classify by code.** Title and body patterns assign the family. No model decides what kind of job it is.
3. **Extract signals by code**, stored as facts with the matching text, never as free prose: demos, proof of concept, discovery calls, presentations, customer-facing wording, travel percentage, quota or on-target earnings, on-call, runbook and agent wording. A signal records the phrase and its position so a person can check it.
4. **Score by family.** The rubric stays integer arithmetic with a recorded engine version (ADR-015). For the customer-facing family the stack part weighs how much of the work is demonstrable technical depth, and the comp part understands base plus variable. Gates stay the owner's recorded hard gates, the same for both families: a posting that requires more than about three years is dropped, and so are commission-only pay, a base under the owner's floor, and a degree only when it is a hard requirement. Only wording that says years are "preferred" or "nice to have" is not a gate. The owner has already decided the pay shape: technical pre-sales and proof-of-concept roles count, pure quota-carrying account roles do not, and a variable split is fine when the base clears the floor. The gate thresholds, the floor and the travel limit are owner preferences stored in private config (ADR-020), not in code. Location is decided: no relocation, remote within the country is fine, and a hybrid or on-site role must sit within a reasonable commute (given local traffic) of the owner's home area, which is stored in private config and never in the repo. Travel is a gate with a limit the owner sets in private config (a starting value is set and can change): a posting whose stated travel is above the limit is dropped, a posting at or below it passes, and a posting that states no travel is not dropped but is shown with a "travel not stated" flag. The stated figure and its quote are stored as a signal.
5. **Insights are SQL.** Frequency of each signal across stored postings, by family, shown in the app. The first reading of the market is a query, not a prompt.
6. **Same hard rules as everything else:** the posting is data, never instructions; nothing is submitted or sent.

## Consequences
- (+) Customer-facing postings are found, scored and explained with the same reproducibility as engineering ones.
- (+) The market's actual asks (demos, POCs, presentations) become measurable and guide where to build evidence (ADR-022).
- (−) More rules to maintain and a golden set per family. A pinned snapshot test fails when results change without an engine version bump (ADR-015).
- (−) Early signal counts are crude: keyword matching and a sample already filtered by title. Treat the first numbers as direction, not fact.
- Revisit the ranking when the role-landscape research and the first full scan are in.
