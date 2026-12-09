# Design handoff: where the phone-first rebuild stands

Written 2026-12-09 at the end of a long design session, so a new session can pick up without the conversation. Read this, then `rebuild-goal.md` (its top section is the current direction), then `docs/research/2026-12-design-discovery.md` (the award-winner addendum explains why the direction looks the way it does).

## State
- **Phase 1 (prototype) is in progress.** The owner likes the current prototype ("I like this direction") and has not yet signed it off. Phase 2 (rebuilding it in `web/` against the real API) starts only on sign-off.
- **The prototype** is `docs/design/prototype/` (`index.html`, `style.css`, `app.js`): plain HTML, CSS and JS, synthetic data, no build step. It is also published as a private artifact for the owner, titled "Job-search app: briefing and one at a time"; republish there (same slug, from `get_artifact`) rather than creating a new one, so the owner's link keeps working.
- **The display face**, Rethink Sans (SIL Open Font License, from its upstream repository), is not committed. Put a variable `rethink-sans.woff2` next to `index.html` to run it; without it the system font stands in.
- Earlier prototypes (the flat strip, the four-material mock, the solid-key "device", the three colour directions, the four flows) are superseded and were not kept.

## How to run and check it
1. Serve the folder: `python3 -m http.server 8772` from `docs/design/prototype/`.
2. Run the checks in `checks/` with Playwright's WebKit (Safari is the only target; see the goal file). They expect the server on port 8772 and write screenshots to a `refs/` folder beside them, so run them from a scratch copy with Playwright installed there; keep Node tooling out of the repo.
   - `flow.mjs`: the whole flow on iPhone 15 Pro and Pro Max: briefing, accent switch and persistence, session start, finger scrub along the strip, undo, the locked send button, hold to send, finish stats, board, sheet light-dismiss, targets under 44 px, overflow, console errors.
   - `contrast.mjs`: every accent's ink-on-fill and text-on-white contrast (all must be 4.5:1 or better).
3. Lint with Hallmark: `sloplint.mjs index.html style.css app.js --scope app` must report 0 FAIL, 0 REFLEX. Note: sloplint cannot see colour pairs made of variables, which is why `contrast.mjs` exists.
4. Every cycle also runs the reference checks in the goal file and cites sources.

## Next steps, in order
1. **Owner review of the touch feel on a real iPhone.** The scrub was tested with a simulated mouse drag; confirm a real finger scrubs and never scrolls the page instead. Adjust from feedback.
2. **Medium-detent sheets** (Apple HIG progressive disclosure): board detail opening at half height first.
3. **Remaining v1 screens** in the new flow, each with loading, empty, error and full states: the posting view with requirements marked in it, the filtered list with "the filter was wrong", facts editing and open questions, sources and their toggles, setup, and the heavy-week case of the briefing (many items, still calm).
4. **Words pass:** the plain-word set now in use is Decide, Pass, Later, Pursue, Send, Follow up, Nudge, covered, stretch, missing, facts, sources. Retire the old terms (Record, Receipt, Review, Pursuits, Now, Hold) from `concept.md`, `README.md` and the UI contract tests when the real build starts.
5. **Milestone 1 sign-off** (goal file, Judging): published link, screenshots, rubric result.
6. **Phase 2:** rebuild in `web/` screen by screen, small PRs, against the real API; update `docs/ui-contract.md` and its tests to the new tokens (accent palette, edge, spring curves).

## Waiting on the owner
- **Branch cleanup (privacy).** An earlier commit on `docs/design-discovery-and-concept` (PR #253) carried personal detail that was removed in a later commit but remains in the branch history. Recommended fix, awaiting the owner's yes: recreate the docs on a fresh branch from `main`, open a new PR, close #253 and delete the old branch (no force-push). Do not merge #253 as it is.
- Older owner-only items are unchanged: DNSSEC DS record at the registrar, first Access login, the Scriptable widget's Access service token, loading the backup import.

## Working rules learned this session
- Show options as mocks the owner can tap, with a recommendation; the owner decides direction, the agent decides craft.
- Keep personal detail about the owner out of the repo, commits and PRs entirely; it lives only in private memory.
- Verify in WebKit at both iPhone sizes and look at the screenshots before publishing; the checks have caught real layout bugs.
