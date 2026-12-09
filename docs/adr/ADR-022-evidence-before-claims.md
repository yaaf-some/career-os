# ADR-022: Evidence before claims, and what counts as evidence

- **Status:** accepted, 2026-12-09
- **Builds on:** ADR-020 (every generated claim cites a fact), ADR-019 (cloud-session-first)

## Context
Gaps found in real applications are mostly about proof, not skill: no external customer, no demos or talks, no hands-on experience with a target vendor's product. The fact bank's rule that every claim cites a fact is what keeps documents honest, and it means a gap can only be closed by creating something real, not by wording. This project is itself a source of evidence (an operated pipeline, runbooks, a failure playbook), but only if it is written up where a reader can check it.

## Decision
1. **A claim enters the fact bank only when an artifact exists and is linked.** Before that it is a gap or work in progress and is labelled as such. A program rejects any document claim without a citation (ADR-020), so this is enforced, not requested.
2. **Evidence types, in order of value for effort:**
   - a written case study of work that already exists (for example the agent-runbook system, with its failure playbooks);
   - a recorded short demo of a working system, with a written guide;
   - hands-on use of a target vendor's product, written up honestly, plus a contribution to its open-source parts where one exists;
   - one real external engagement, with permission: discovery questions, a proof-of-concept plan with success criteria, a recommendation and a handover;
   - a talk or written post, public and linkable.
3. **This repository publishes only what is safe and general:** architecture, decisions, runbooks, research and the code. Personal positioning, the project plan, target companies and drafts stay private in D1 and R2 (ADR-020), never in git.
4. **Evidence is dated and versioned.** Each artifact records what it shows, when it was made and what it does not show, so a claim cannot outgrow its proof.
5. **Honest framing is a rule, not a style:** never claim product experience, customer experience, or outcomes that the artifact does not show. The draft validator rejects banned or unsupported claims before a draft reaches the review queue.

## Consequences
- (+) Documents stay credible, and each gap points at a concrete, checkable thing to build.
- (+) The operating system of this project doubles as portfolio evidence.
- (−) Building evidence takes real time and, for external engagements, another person's trust. It cannot be automated away.
- (−) The private plan lives outside git, so cloud sessions only see it through the authenticated app, not the repository.
