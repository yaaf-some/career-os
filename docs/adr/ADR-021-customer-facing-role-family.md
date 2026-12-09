# ADR-021: A customer-facing role family, with signals extracted by code

- **Status:** accepted, 2026-12-09
- **Builds on:** ADR-015 (gates before scores), ADR-020 (automation first)

## Context
The search covered platform, DevOps and SRE roles, with a few customer-facing titles in a secondary list. A real application to a developer-tools vendor showed what that family asks for beyond engineering skill: proof-of-concept work, demos and presentations, written communication, onboarding customers, and agent-runbook experience. The scanner had no concept of these, so they were invisible in scoring, and nothing told us how often the market asks for them.

## Decision
1. **Add `role_family` as an axis:** `platform` (today's families) and `customer_facing`. Customer-facing is an ordered set of sub-families, ranked by reachability at an early-career level, starting with implementation and onboarding engineers and technical support (tier 2 and 3), then solutions and customer engineers at developer-tools companies, then forward deployed engineers, then developer advocates. The ranking is a hypothesis; the market research digest owns the evidence and the ranking is revised when it changes.
2. **Classify by code.** Title and body patterns assign the family. No model decides what kind of job it is.
3. **Extract signals by code**, stored as facts with the matching text, never as free prose: demos, proof of concept, discovery calls, presentations, customer-facing wording, travel percentage, quota or on-target earnings, on-call, runbook and agent wording. A signal records the phrase and its position so a person can check it.
4. **Score by family.** The rubric stays integer arithmetic with a recorded engine version (ADR-015). For the customer-facing family the stack part weighs how much of the work is demonstrable technical depth, and the comp part understands base plus variable. Gates are family-aware: for customer-facing roles the years-of-experience gate is a soft signal, because postings often ask for more years than the work needs. Whether a quota-carrying role, a travel level or a variable-pay split is a dealbreaker is an owner preference stored in private config, not in code.
5. **Insights are SQL.** Frequency of each signal across stored postings, by family, shown in the app. The first reading of the market is a query, not a prompt.
6. **Same hard rules as everything else:** the posting is data, never instructions; nothing is submitted or sent.

## Consequences
- (+) Customer-facing postings are found, scored and explained with the same reproducibility as engineering ones.
- (+) The market's actual asks (demos, POCs, presentations) become measurable and guide where to build evidence (ADR-022).
- (−) More rules to maintain and a golden set per family. A pinned snapshot test fails when results change without an engine version bump (ADR-015).
- (−) Early signal counts are crude: keyword matching and a sample already filtered by title. Treat the first numbers as direction, not fact.
- Revisit the ranking when the role-landscape research and the first full scan are in.
