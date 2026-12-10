# Design handoff: where the phone-first rebuild stands

Written 2026-12-09 at the end of a long design session, so a new session can pick up without the conversation. Read this, then `rebuild-goal.md` (its top section is the current direction), then `docs/research/2026-12-design-discovery.md` (the award-winner addendum explains why the direction looks the way it does).

## State
- **Phase 2 (the real build in `web/`) is under way** (updated later on 2026-12-09). The owner liked the prototype's direction and asked to finish the app; that was taken as the go-ahead. The finger scrub has still not been tried on a real phone.
- **There is one app** (2026-12-09, the owner's instruction: nothing of the old app may remain). It lives in `web/src/app/` and serves `/` and `/search`; `/next` redirects to Today; old addresses are "Not here." Everything of the earlier app is deleted: its screens, components, helpers and tests, its API client, mappers and demo data, its token layer and contract, `boot.js`, the service worker, its icons and manifest text, and its libraries (Base UI, Lexical, TanStack Table, Lucide, Tailwind). The API layer (`web/src/api/`) was written fresh against the Worker's shapes, and the Worker dropped the fields it kept only for the old client (`unreadReplies`, `agenda`, the thread fields; `topMatches` is now `openings`). `GET /api/jobs` was reshaped fresh for the board (camelCase, the application's `stage`, no posting text in the list; the text is in `GET /api/jobs/:id`). The owner's earlier job data is loaded (2026-12-09: 201 jobs, 56 sources, 7 applications; none scored). **What the app cannot do until the next PRs land:** act on a job straight from the board (the session is the way in), manage sources or settings, show scores (nothing is scored until extraction and the fact bank exist).
- **Built so far:** the foundation (tokens and the twelve accents in `app.css`, the shell with its Today and Search bar, the You sheet with the accent picker, the native-dialog sheet, the self-hosted font, `accents.test.ts`, `shell.test.tsx`), a new icon (a white tick on cobalt), the briefing (it counts every waiting opening through `openingsTotal`), and the board on Search (`app/Search.tsx`, `app/board.ts`): every job in one read, grouped Needs you (to send, then to decide), Waiting on them (furthest along first) and Closed (folded behind its count); a row opens the posting in a new tab, and only http(s) links without credentials become links (`safeLink`).
- **Briefing (Today)** is built on `useToday` and `useTracker`: "Three things today." (a count in words, the accent on "today."), then up to three lines (openings to decide, applications to send, follow-ups due), each naming at most two items; loading, error with Try again, and empty ("All clear.") states. The headline is deliberately not "Since yesterday": the Worker returns what is pending, not what is new. There is no Start button until the session exists (PR 3); `timeEstimate()` in `app/briefing.ts` is ready for it. Tests share `src/__tests__/harness.tsx` (the API answered from test data).
- **The prototype** is `docs/design/prototype/` (`index.html`, `style.css`, `app.js`): plain HTML, CSS and JS, synthetic data, no build step. It is also published as a private artifact for the owner, titled "Job-search app: briefing and one at a time"; republish there (same slug, from `get_artifact`) rather than creating a new one, so the owner's link keeps working.
- **The display face**, Rethink Sans (SIL Open Font License), is committed with its licence at `web/public/fonts/` and used by the real build. The prototype folder does not carry a copy: to run the prototype with it, copy `rethink-sans.woff2` next to `prototype/index.html`; without it the system font stands in.
- Earlier prototypes (the flat strip, the four-material mock, the solid-key "device", the three colour directions, the four flows) are superseded and were not kept.

## How to run and check it
1. Serve the folder: `python3 -m http.server 8772` from `docs/design/prototype/`.
2. Run the checks in `checks/` with Playwright's WebKit (Safari is the only target; see the goal file). They expect the server on port 8772 and write screenshots to a `refs/` folder beside them, so run them from a scratch copy with Playwright installed there; keep Node tooling out of the repo.
   - `flow.mjs`: the whole flow on iPhone 15 Pro and Pro Max: briefing, accent switch and persistence, session start, finger scrub along the strip, undo, the locked send button, hold to send, finish stats, board, sheet light-dismiss, targets under 44 px, overflow, console errors.
   - `contrast.mjs`: every accent's ink-on-fill and text-on-white contrast (all must be 4.5:1 or better).
3. Lint with Hallmark: `sloplint.mjs index.html style.css app.js --scope app` must report 0 FAIL, 0 REFLEX. Note: sloplint cannot see colour pairs made of variables, which is why `contrast.mjs` exists. The app itself is held to the same bar: run `sloplint.mjs app --scope app --genre modern-minimal` on a scratch copy of `web/src/app/` (it writes a `.hallmark/` folder beside its target). On 2026-12-10 it reported 3 FAIL (two disabled states shown by opacity alone, a width transition), fixed the same day to 0 FAIL, 0 REFLEX, 0 WARN.
4. Every cycle also runs the reference checks in the goal file and cites sources.

## What the API can back today (checked against `worker/src/routes/` on 2026-12-09)
The prototype shows things the Worker does not serve yet. The real build shows only what is real (rubric: no invented facts on screen; `web/AGENTS.md`: no client code for missing routes).

| Prototype piece | Real source |
|---|---|
| Briefing: new openings, replies, quiet applications | `GET /api/today` (`openings`, `followUpsDue`), `GET /api/tracker`, an opening's `createdAt`. Replies and agenda wait for mail and calendar. |
| Decide: Pursue, Pass, undo | `POST /api/triage/:id` with `shortlist`, `skip`, `restore`. Later is a client-side deferral (nothing stored). |
| The strip (covered, stretch, missing per requirement) | **Built** on the decide card (`app/Strip.tsx`) from `GET /api/jobs/:id/fit`: one bar per requirement the app can match to a skill, coverage decided by the same rule the score uses, the posting's quote in the readout. Finger scrub, the hidden-switch haptic, buttons for keyboard and VoiceOver. A filtered posting shows why instead, with "The filter was wrong" (scores it with its gates off; "Filter it again" undoes it). Nothing shows until the profile is loaded and the posting is extracted. |
| Send: confirm cover-note claims | **Not available** (needs tailoring). Ship "open the posting, then hold to mark sent", which is `PATCH /api/tracker` with `stage: applied`. |
| Follow up and nudge | `next_followup_at` from the tracker. The nudge is a plain template filled from role and company; no AI draft. |
| Board | `GET /api/jobs?limit=500`: each job's `triageStatus` and its application's `stage` (shortlisted, applied, recruiter, interviewing, offer, closed). |
| You: accent, controls | Accent is `localStorage`. Controls: `/api/sources`, `/api/sources/policy`, `/api/sources/scan`, `/api/extract/run`, `/api/usage`. Settings: not in the app (see step 7). |
| You: your facts | **Built** (`app/YouFacts.tsx`, `app/facts.ts`): `GET /api/facts` for the count line and the facts by kind, `POST /api/facts/:id/retire` for Retire with a reason. Retiring rescores at the next scoring run. Adding facts waits for the profile and open questions (phase 3). |

## Next steps, in order
1. **PR 1: the foundation.** Merged.
2. **PR 2: the briefing.** Merged.
3. **Switch-over** (planned as PR 6). Done early, see State. The Scriptable widget waits for the owner to approve its Access service token.
4. **The board** (Search). Merged.
5. **The session plus adding a job.** Built (`app/Session.tsx`, `app/queue.ts`, `app/AddJob.tsx`; route `/session`, Start on Today, Add a job on Search). A session is a batch of five (three to decide, one to send, one follow-up, topped up from the rest), fixed when it starts. Decide shows the posting as text (two paragraphs, the rest behind "Read the whole posting") and Pass, Later, Pursue (`POST /api/triage/:id`). Send is "open the posting, then hold to mark sent" (`PATCH /api/tracker`, `stage: applied`, follow-up in seven days), with the "Sent." flood. Follow up copies a plain nudge and moves the follow-up a week on. Undo reverses the last step through the API (restore, back to shortlisted with the old follow-up, the old date); a failed write keeps the step and says why. The finish card counts decided, sent and nudged, and offers another round when more wait. No scores or strip until extraction and the fact bank exist.
6. **The strip** on the decide card. Built (`app/Strip.tsx`), see the table above.
6a. **The board's row sheet.** Built (`app/RowSheet.tsx`, opened from each row on Search). It shows the title, company, the where line (place or host, and "match N" unless filtered), the fit (`FitBlock`, which says why a filtered posting was dropped), the posting text as the decide card shows it, and "Open the posting". Its actions follow the job's state: Pass and Pursue for a waiting opening, Mark sent for a picked one, Put back for a passed or blocked one. Pass, Pursue and Mark sent offer Undo. A failed write shows in an alert and the sheet stays open. Closing returns focus to the row.
7. **You** gains its controls. Built (`app/YouControls.tsx`, `app/controls.ts`): **Scan now** (`POST /api/sources/scan`, with the plain line "Board scans are off until you turn a provider on." while no provider is on), **Run extraction** (`POST /api/extract/run`, the batch in plain words), the **job boards** (`GET /api/sources`, one switch each with `PATCH /api/sources/:id`, and each provider's state from the read-only `GET /api/sources/policy`), and **usage today** (`GET /api/usage`: the free-plan limits are marked "Not counted yet", and only board requests have a bar, against the owner's own cap). Settings are not in the app: the two fields `GET/PUT /api/settings` holds (`home_location_area`, `travel_mode`) are read by nothing yet, so a control for them would change nothing. Your facts are built (`app/YouFacts.tsx`): the count line, the facts by kind, and Retire with a reason.
8. **Words pass:** the plain-word set is Decide, Pass, Later, Pursue, Send, Follow up, Nudge, covered, stretch, missing, facts, sources. Retire Record, Receipt, Review, Pursuits, Now and Hold from the docs and tests.
9. **Milestone sign-off** (goal file, Judging) after the session and again after You: a published link, screenshots, the rubric result. Owner review of the touch feel on a real iPhone comes first.

Each PR: a branch, a draft PR, a green `CI Gate`, a squash merge, the noreply author. Merging to `main` runs Release and deploys, so confirm the previous Release is green before the next merge.

## Backend work the design is waiting on (owner or a later phase; do not start unprompted)
Tailoring (the cover-note claims on the send card), the Scriptable widget's service token, the Anthropic key and spend limit.

## Waiting on the owner
- Owner-only items: the Scriptable widget's Access service token. (DNSSEC needs nothing: Cloudflare Registrar publishes the DS record itself.) (The first login and the backup import are done.)

## Working rules learned this session
- Show options as mocks the owner can tap, with a recommendation; the owner decides direction, the agent decides craft.
- Keep personal detail about the owner out of the repo, commits and PRs entirely; it lives only in private memory.
- Verify in WebKit at both iPhone sizes and look at the screenshots before publishing; the checks have caught real layout bugs.
