# Design handoff: where the phone-first rebuild stands

Written 2026-12-09 at the end of a long design session, so a new session can pick up without the conversation. Read this, then `rebuild-goal.md` (its top section is the current direction), then `docs/research/2026-12-design-discovery.md` (the award-winner addendum explains why the direction looks the way it does).

## State
- **Phase 2 (the real build in `web/`) has started** (updated later on 2026-12-09). The owner liked the prototype's direction and asked to finish the app; that was taken as the go-ahead. The finger scrub has still not been tried on a real phone. The new shell is built **in parallel at `/next`** (`web/src/rebuild/`), unlinked from the live app, so each merge (which deploys) leaves the owner's working screens alone. The last PR points `/` at it and deletes the old screens, the old contract rules and `uiContract.test.ts`.
- **Built so far:** the foundation PR (tokens and the twelve accents in `rebuild.css`, the shell with its Today and Search bar, the You sheet with the accent picker, the native-dialog sheet, the self-hosted font, `rebuildAccents.test.ts`, `rebuild.test.tsx`, the "Rebuild contract" in `docs/ui-contract.md`). Search is a placeholder.
- **Briefing (Today)** is built on `useTodayQuery` and `useTrackerQuery`: "Three things today." (a count in words, the accent on "today."), then up to three lines (openings to decide, applications to send, follow-ups due), each naming at most two items; loading, error with Try again, and empty ("All clear.") states. The headline is deliberately not "Since yesterday": the Worker returns what is pending, not what is new. There is no Start button until the session exists (PR 3); `timeEstimate()` in `rebuild/briefing.ts` is ready for it. Tests share `src/__tests__/rebuildHarness.tsx` (a mocked API and query client).
- **The prototype** is `docs/design/prototype/` (`index.html`, `style.css`, `app.js`): plain HTML, CSS and JS, synthetic data, no build step. It is also published as a private artifact for the owner, titled "Job-search app: briefing and one at a time"; republish there (same slug, from `get_artifact`) rather than creating a new one, so the owner's link keeps working.
- **The display face**, Rethink Sans (SIL Open Font License), is committed with its licence at `web/public/fonts/` and used by the real build. The prototype folder does not carry a copy: to run the prototype with it, copy `rethink-sans.woff2` next to `prototype/index.html`; without it the system font stands in.
- Earlier prototypes (the flat strip, the four-material mock, the solid-key "device", the three colour directions, the four flows) are superseded and were not kept.

## How to run and check it
1. Serve the folder: `python3 -m http.server 8772` from `docs/design/prototype/`.
2. Run the checks in `checks/` with Playwright's WebKit (Safari is the only target; see the goal file). They expect the server on port 8772 and write screenshots to a `refs/` folder beside them, so run them from a scratch copy with Playwright installed there; keep Node tooling out of the repo.
   - `flow.mjs`: the whole flow on iPhone 15 Pro and Pro Max: briefing, accent switch and persistence, session start, finger scrub along the strip, undo, the locked send button, hold to send, finish stats, board, sheet light-dismiss, targets under 44 px, overflow, console errors.
   - `contrast.mjs`: every accent's ink-on-fill and text-on-white contrast (all must be 4.5:1 or better).
3. Lint with Hallmark: `sloplint.mjs index.html style.css app.js --scope app` must report 0 FAIL, 0 REFLEX. Note: sloplint cannot see colour pairs made of variables, which is why `contrast.mjs` exists.
4. Every cycle also runs the reference checks in the goal file and cites sources.

## What the API can back today (checked against `worker/src/routes/` on 2026-12-09)
The prototype shows things the Worker does not serve yet. The real build shows only what is real (rubric: no invented facts on screen; `web/AGENTS.md`: no client code for missing routes).

| Prototype piece | Real source |
|---|---|
| Briefing: new openings, replies, quiet applications | `GET /api/today` (`topMatches`, `followUpsDue`), `GET /api/tracker`, job `created_at`. Replies and agenda are empty until mail and calendar exist. |
| Decide: Pursue, Pass, undo | `POST /api/triage/:id` with `shortlist`, `skip`, `restore`. Later is a client-side deferral (nothing stored). |
| The strip (covered, stretch, missing per requirement) | **Not available.** The scoring engine (`worker/src/scoring/`) is pure and needs extracted requirements plus the fact bank; no route serves either. Show the match score and summary instead and leave the strip out, or label it "not scored yet". Do not map the four `scoreBreakdown` parts to fake requirements. |
| Send: confirm cover-note claims | **Not available** (needs tailoring). Ship "open the posting, then hold to mark sent", which is `PATCH /api/tracker` with `stage: applied`. |
| Follow up and nudge | `next_followup_at` from the tracker. The nudge is a plain template filled from role and company; no AI draft. |
| Board | `GET /api/tracker` (stages: shortlisted, applied, recruiter, interviewing, offer, closed). |
| You: accent, sources, settings | Accent is `localStorage`. Sources: `/api/sources`. Settings: `/api/settings`. Facts: **not available** (profile is phase 3). |

## Next steps, in order
1. **PR 1: the foundation.** Merged.
2. **PR 2: the briefing.** Done when merged (demo data comes from the existing client fallback).
3. **PR 3: the session**: decide (triage, undo), then send (hold to mark sent), then follow up and the finish card. The finger scrub joins only if the strip returns.
4. **PR 4: the board** (Search) and its row sheet, with a medium detent (Apple HIG progressive disclosure).
5. **PR 5: You** gains sources and settings. Facts wait for the profile route.
6. **PR 6: switch-over.** Point `/` at the rebuild, redirect the old addresses, delete the old screens, `uiContract.test.ts` and its token layer, and make the Rebuild contract the contract. Add the Scriptable widget only after the owner approves its Access service token.
7. **Words pass** in the same PR as the switch: the plain-word set is Decide, Pass, Later, Pursue, Send, Follow up, Nudge, covered, stretch, missing, facts, sources. Retire Record, Receipt, Review, Pursuits, Now and Hold from the docs and tests.
8. **Milestone sign-off** (goal file, Judging) after PR 3 and again after PR 6: a published link, screenshots, the rubric result. Owner review of the touch feel on a real iPhone comes first.

Each PR: a branch, a draft PR, a green `CI Gate`, a squash merge, the noreply author. Merging to `main` runs Release and deploys, so confirm the previous Release is green before the next merge.

## Backend work the design is waiting on (owner or a later phase; do not start unprompted)
Discovery and extraction (phase 3), the profile and fact bank, tailoring, the Scriptable widget's service token, the Anthropic key and spend limit.

## Waiting on the owner
- Owner-only items: DNSSEC DS record at the registrar, first Access login, the Scriptable widget's Access service token, loading the backup import.

## Working rules learned this session
- Show options as mocks the owner can tap, with a recommendation; the owner decides direction, the agent decides craft.
- Keep personal detail about the owner out of the repo, commits and PRs entirely; it lives only in private memory.
- Verify in WebKit at both iPhone sizes and look at the screenshots before publishing; the checks have caught real layout bugs.
