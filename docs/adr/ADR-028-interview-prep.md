# ADR-028: Interview prep from the owner's verified facts

- **Status:** accepted, 2026-12-10
- **Builds on:** ADR-022 (evidence before claims), ADR-026 (tailoring by template and verbatim facts), ADR-027 (the tailored CV)

## Context
A sent application that reaches a recruiter reply or an interview needs preparation, not a document to send. The owner needs to see, for each requirement the posting states, what they can honestly talk about and what is left to work on. The cover note and CV already read the same strip (`stripWithSupport`) as the decide card, so the evidence exists. Nothing here is sent to anyone.

## Decision
1. **No model text, no new storage.** The prep is computed on read from the posting's requirements and the fact bank (`worker/src/tailor/prep.ts`, `GET /api/jobs/:id/prep`). Each requirement carries the posting's own quote and, where facts back it, the owner's fact statements byte for byte. Nothing is written, so there is no draft, approval or freeze.
2. **Which facts may be spoken to:** current, `verified`, not retired, with a clean statement (the checker's `statementProblem`). `allowed_uses` is not consulted: it limits what may be put in a document that leaves the app, and prep stays private to the owner. A draft, work-in-progress, retired or superseded fact is never shown as something to talk about.
3. **Three states per requirement, from the strip:** `talk` (covered, with up to three facts, strongest kind first), `near` (a stretch: the facts are shown, labelled close, to be framed with care), `prepare` (missing, a skill the app does not know, or covered only by facts that are not verified yet, so there is nothing to say).
4. **Where it shows.** On the row sheet of an application at `recruiter` or `interviewing`, as "Interview prep", with a Copy prep button that copies plain text. Owner only: the operator and widget tokens are refused (`access.ts`).
5. **Quotes are data.** Posting quotes are rendered as text, never as markup (`docs/trust.md`).

## Consequences
- (+) Same evidence as the strip: the prep cannot disagree with the decide card.
- (+) No state to keep true, nothing to approve.
- (−) Prep is only as good as the fact bank: a fact tagged wrongly or left unverified shows as a gap. Fixing it is editing the fact, not the prep.
- Later, not built: a tracker of interview rounds and questions asked, and the weekly digest.
