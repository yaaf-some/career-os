# ADR-020: Automation first, AI second: how work is divided

- **Status:** accepted, 2026-12-09
- **Builds on:** ADR-015 (gates before scores), ADR-016 (Anthropic opt-in), ADR-019 (cloud-session-first)

## Context
The product discovers jobs, scores them, builds a profile, investigates companies and drafts documents. An earlier Python pipeline already showed that scripts beat model guesswork almost everywhere: scanning, gating, scoring and expiry sweeps are deterministic, and the model only earns its place where a human would otherwise read prose. Budget is a hard constraint: Cloudflare's free plan, a Claude Pro subscription for operator work, and a $5 API balance as the last resort.

## Decision
**Rule: automation decides; AI only reads and drafts.** If a step has a right answer a program can compute, a program computes it. Use AI only where input is unstructured prose or the output is a draft a human will review.

Tiers, in the order to reach for them:

1. **Automation** (Workers, Cron, Queues, D1): collection, normalisation, dedupe, gates, scoring, expiry sweeps, insights (SQL), budget accounting, citation and policy checks. Deterministic, tested, reproducible, versioned (ADR-015).
2. **Workers AI** (free daily Neurons): the leftover fuzzy reading after parsers and regexes have run, for example classifying or extracting from a posting. Output is only accepted if code can verify it against the source text (verbatim quote check). Quality is measured on a golden set before it is trusted.
3. **Claude as operator** (cloud sessions and scheduled tasks on the subscription, a human in the loop): shortlist company research with sources, tailored documents, interview prep, profile interviews. Output lands in a review queue; nothing leaves the app without approval.
4. **Claude API (the $5):** last resort, off by default. Enabled only for a named step, with a console spend limit and the in-app daily budget and kill switch (ADR-016).

| Work | Tier |
|---|---|
| Source collection (boards, feeds, structured pages), dedupe, full-text backfill, expiry | 1 |
| Gates and scoring | 1 only. A model never produces a score |
| Extracting pay, years, clearance, location | 1 first, then 2 for the remainder |
| Insights and funnel statistics | 1 |
| Company research (shortlist only) | 3 |
| Tailored CV and cover letter | 1 only: template plus verbatim facts, no model text (ADR-026) |
| Interview prep | 3, validated by tier 1 code |
| Profile and fact bank | human plus 3, citation check in tier 1 |
| Approvals | human |

### Hard rules
- AI never scores, never sends or submits anything, and never chooses a URL to fetch.
- External content is data, never instructions (`docs/trust.md`). Posting text goes in an untrusted delimiter; output is parsed against a schema.
- Every claim in a generated document cites a fact in the fact bank; a program rejects any that do not. A requirement with no supporting fact is listed as a gap, never covered by a claim.
- Every AI call writes an audit row: task, tier, model, prompt version, tokens, outcome.

### Roles (vocabulary)
- **Orchestrator:** the cloud session or scheduled task that decides what to do next.
- **Workers:** cheap subagents (Haiku) for bounded research or drafting.
- **Advisor:** a stronger model consulted before approach changes and before declaring work done.
- **Automation:** the Worker, Cron and Queues, running without a model.

### Where the data lives
D1 (structured) and R2 (documents, drafts, exports) are the source of truth, behind Access. Personal data never enters git. The earlier iCloud folder is an import source (loaded on 2026-12-09, see `docs/runbooks/import.md`), then an archive.

### How the operator reaches private data
Through the app's API, authenticated with an Access service token held as a cloud-environment network secret, so the token never appears in the session. **UNVERIFIED:** whether service tokens and path-level Access policies are available on the free plan. Confirm before building on this. If they are not, the operator works from an owner-run export and import instead.

## Consequences
- (+) Cheap, fast and reproducible; AI cost and risk stay small and visible.
- (+) A score can always be explained and re-run.
- (−) Writing and testing parsers and rules is more work than prompting. That work is the point.
- (−) Operator work shares subscription limits with development and runs on a schedule, not instantly.
- Revisit tiers 2 and 4 when measured quality on the golden set, or the budget, changes.
