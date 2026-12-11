# ADR-029: One skill away, and a plan for the rest of the free tier

- **Status:** decision 1 accepted, 2026-12-10. Decisions 2 and 3 are proposals: each waits for the owner's yes before it is built or deployed.
- **Builds on:** ADR-015 (gates before scores), ADR-017 (Cloudflare Workers), ADR-021 (customer-facing role family), ADR-022 (evidence before claims), ADR-024 (D1 data model)

## Context
The board answers "which job next". It does not answer the question a job search turns on over weeks: what should I learn or build next, and what would it open? The engine already knows: every scored posting carries its requirements and the bank's coverage of each. Nothing used that to look forward.

The Worker also uses a small part of what the Workers Free plan includes. Durable Objects (SQLite), Workflows, Analytics Engine and R2 are free and unused. The free-plan numbers are in `docs/research/2026-12-verified-limits.md`; anything not listed there is checked against Cloudflare's pricing pages before it is relied on.

## Decision
1. **One skill away (built).** A pure function (`worker/src/scoring/reach.ts`) takes the open postings, the fact bank and the match floor. For every requirement tag the bank does not cover with project or production work, it runs the real `evaluate` again with one assumed project fact for that tag, and reports how many postings would clear the floor (`opens`), how many would rise at all, and by how much. Gates do not read the fact bank, so a dropped posting stays dropped and is left out. Because the numbers come from the engine itself, they cannot drift from the scores. `GET /api/reach` serves it read-only; nothing is stored, and the assumed fact never reaches D1. Each lifted job carries `must`: whether its posting calls that skill a must (weight 3) or a nice-to-have.
   - **Search as water (built, 2026-12-11).** Search draws the match floor as the owner's line. Above it: the surface (to send, or at or over the floor) and, out at sea, sent applications waiting on others. Under it: the shallows (up to 10 points under), postings still being read, the deep, and the seabed (passed and closed, folded). Each shallow job names the one skill that alone would lift it highest over the line, and jobs held by the same skill are grouped as an anchor (`web/src/app/anchors.ts`). An anchor offers three answers, none of which changes a score: "I have proof" says how to add the fact through import, "I'll work on it" keeps a plan on this device only, and "Let them sink" passes on the held jobs after a confirm (the same Pass as the row sheet). The line is the one warm colour on the screen; motion stops under reduced motion.
   - **The whole app as water (built, 2026-12-11).** The light screens are the air over the water: a pale sea-glass ground and a deep teal ink (every accent still clears 4.5:1, `accents.test.ts`), with screen titles set in the gauge face. Today is a tide report (`app/briefing.ts`: `tide`, `dayPart`, `shoreLines`): one sentence on the water ("Calm water. Three things today."), never louder than "Busy water.", and "Still water." from 10 pm to 5 am whatever waits; replies (recruiter, interviewing, offer) on the shore in the tide colour; the openings at or over the line floating with their match; Start, which opens the session; then the line, the count of jobs in the shallows (a link to Search) and the week under it. Search puts the same replies on the shore above the surface. The session is the dive: the whole screen goes deep and its match reads in the tide colour. Today's ring is gone; how much is done today moved into Start ("Keep going, 2 done, about a minute left").
   - Cost: at most 200 postings per read, each evaluated once per uncovered tag against only the facts that share its tags. That stays inside the free plan's 10 ms of CPU and a handful of D1 queries.
2. **The rest of the free tier (proposed).** In order of value, each a separate change through the existing Infra and Release workflows:
   - A per-owner Durable Object ("desk") that holds live state and timers, with a hibernating WebSocket so the app updates without polling; Cron moves to its alarms.
   - Workflows for the scan, read and score pipeline, so each step retries on its own and a partial failure resumes instead of starting over.
   - A nightly D1 export to R2, with a restore drill in CI.
   - Analytics Engine for request and budget metrics, with a budget check that turns the app read-only at 80% of any free-plan limit.
   - Gradual deployments (a share of traffic first) for Worker versions.
   - Anything public, such as a proof page for a sent CV, is out of scope until the owner decides to have a public showcase.
3. **Customer-facing roles (proposed).** The search already looks for customer-facing titles and classifies them by code (ADR-021), but scoring is the same for both families, and one `customer-facing` tag stands for demos, proofs of concept, presentations, discovery calls and onboarding. Proposed, with an engine version bump: split that tag into those asks so a gap names what is missing, and score the customer-facing family as ADR-021 decision 4 describes. One skill away then shows which customer-facing ask would open the most roles.

## Consequences
- (+) The owner sees, for each job just under the line, the one ask that holds it there, in the same numbers that rank the board.
- (+) No new binding, secret or resource for decision 1: it ships through the normal release.
- (−) "Assumed project work" is a model of the future, not a claim. The app never shows it as something the owner has, and nothing in it reaches a cover note or CV.
- (−) A posting's requirements depend on extraction; postings not read yet are not counted.
