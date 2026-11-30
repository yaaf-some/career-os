# EVO-21 critique: the whole web app (2026-11-30)

⚠️ DEGRADED: single-context (owner preference, no subagents). The design review (A) was written from screenshots and code before the detector output (B) was read. B was then run on the sources and on each rendered route at 1440×900 and 390×844.

- **Target:** a throwaway instance (`e2e/run-local.sh 18100`, mock AI) seeded with 15 synthetic jobs: 8 in triage, 6 in the pipeline (saved, 2× applied, recruiter screen, interviewing, offer), 1 skipped. Google was not connected.
- **Captured:** every route, light theme, at both widths (`impeccable shot`); dark theme for Triage, Jobs, Today, Job page and the board (headless Chrome with `prefers-color-scheme: dark`).
  - Dark phone captures (Triage, Today) and the job page's Fit, Activity and Documents tabs were captured through Chrome DevTools device emulation (a small CDP script, no Playwright). An earlier headless pass that couldn't size the window below about 500px was discarded.
  - In dark mode at phone width, the Google banner takes about 135 of 844px above the triage deck.
  - Screenshots stay in the session scratchpad and are not committed.
- **Not rendered (reviewed from code only):** dialogs, the command palette, quick add, onboarding and the access gate. Each needs an interaction or household login to reach.
- **Data caveat:** mock AI gives every job a score of 78, so score variety wasn't judged.

Each issue is tagged **[refine]** (fixable inside the EVO-12 world) or **[world]** (a new visual world would change it, not just a tidy-up).

## Design health score (whole app, Operate mode)

| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of system status | 3 | Good: local AI status, triage progress, counts. But the Google banner takes the top of every page whatever you're doing |
| 2 | Match system / real world | 2 | Internal language leaks out: "Deep analysis (Blocks A–G)", env var names (`GOOGLE_DRIVE_OUTPUT_FOLDER_ID … in .env`), "Saved to · Offer" in Recently moved, `dd/mm/yyyy` fields with no label |
| 3 | User control and freedom | 3 | Triage undo, an undo history, archive kept separate from delete, confirms before Google writes |
| 4 | Consistency and standards | 2 | The board uses native `<select>` and date inputs while the rest of the app uses Base UI; the board lives under "Jobs"; there are 4 ways to add a job; count tiles look different on Jobs, Today and Rescore |
| 5 | Error prevention | 3 | Disabled actions say why ("Connect Google in Settings…"); writes are confirmed and rate-limited |
| 6 | Recognition rather than recall | 3 | Icons and labels together, keycaps on the triage dock, ⌘K shown in the sidebar |
| 7 | Flexibility and efficiency | 3 | J/K/X/S, the palette, density, list vs deck. But Today makes the phone user scroll 3,000px before reaching anything to act on |
| 8 | Aesthetic and minimalist design | 2 | Card soup: Today stacks 11 bordered sheets, the job page 6, Settings is one 4,000px page. Tiles, rings and chips repeat on every screen |
| 9 | Error recovery | 2 | Setup errors are fixed through server env vars; the disconnected banner can't be dismissed or snoozed |
| 10 | Help and documentation | 2 | Some good inline help ("What each step counts"), but setup assumes you know `.env` |
| **Total** | | **25/40** | **Acceptable** (the top of the band): a solid foundation, but significant improvements are needed |

## Design specificity verdict

**My assessment.** The app is clean and well built, but it is **category-interchangeable**. With the name covered, it reads as a tidy productivity template: a warm off-white ground, a system sans, a serif title, rounded bordered cards, a terracotta button, a score ring, monogram tiles and a stat-tile row. Nothing on screen says *private*, *local*, *grounded* or *decide fast*. The one product-specific idea, the swipeable triage deck, is the most designed part. Everywhere else the same sheet-with-a-header block is reused. impeccable's Operate rules name this exact pattern ("a grey screen with one accent colour is the category default without the category's polish"). EVO-12 removed the slop but never gave the product a signature.

**Detector.**
- **Sources:** 1 finding, `bounce-easing` (`--ease-spring`, `web/src/index.css:20`). Otherwise clean, which reflects EVO-12's contract.
- **Rendered pages:** 61 findings across 16 page×viewport runs. Real ones:
  - `low-contrast` (both themes):
    - accent-strong on the alert-banner tint: 4.3:1 (the banner's "Settings" link);
    - good-green on good-soft: 4.3:1 (the "Profile loaded" and "Verified" chips on Files).
  - `undersized-ui-text`: the score figure in the board's small rings is 9.3px.
  - `skipped-heading`: h1 → h3 on Today and the job page.
  - `nested-cards`: Settings at phone width.
  - `line-length`: about 107 characters in Settings help text.
  - `edge-flush-cards`: on the board.
  - `straggler` ×7: single-word last lines.
- **False positives:**
  - `text-occlusion` ×20: the score number sits on its SVG ring, and the triage deck stacks the next card behind the current one, both on purpose.
  - The contract's `tokenContrast.test.ts` checks token pairs on plain surfaces but not on tinted ones, which is how the two contrast misses got through. The detector found what the tests can't see.

## What's working

1. **The triage deck and dock.** A real product mechanism: one card, its fit broken down, Skip and Save with keycaps, undo, swipe, progress. It's the right shape for "decide fast".
2. **Trust is built in, quietly.** Confirms before Google writes, "Connect Google in Settings to…" explanations, "Local AI: ready" in the footer, archive kept separate from delete. The plumbing for "trust is visible" exists.
3. **The EVO-12 base.** One token file, `light-dark()`, a 44px coarse floor, a keyboard path everywhere, and a contract the tests enforce. Whatever the decision, this engineering carries over.

## Priority issues

1. **[P1] [refine] The app opens on the wrong screen, and the phone path to the core job is long.**
   - `/` is the Jobs list, a weekly tool.
   - The daily job is Triage on the phone. Today there puts the triage call to action under a goal form, a streak, follow-ups, needs-a-reply and ready-to-apply, and the page runs 3,262px.
   - The phone tab bar gives Jobs, Triage, Today, Files and Settings equal weight; Files and Settings are setup surfaces.
   - *Fix:* land on Today or Triage. Make Today a short "next decision" page with triage as its single primary action. Collapse the phone tabs to Today · Triage · Jobs, with the rest under a "More".
   - *Command:* `/impeccable distill today`, `/impeccable layout` the shell.
2. **[P1] [world] Card soup and repeated widgets flatten the hierarchy.**
   - Today has 11 sheets of equal weight, the job page 6, Settings and Files are long sheet stacks, and Jobs, Today and Rescore each repeat a count-tile row.
   - Every section has the same visual weight, so nothing leads.
   - This breaks the spirit of contract rule 6 ("one hairline per sheet"): there's one hairline per *section* and a dozen sheets per page.
   - *Fix:* inside the current world, merge sections into one sheet per page area with divided rows, and keep one count row app-wide. A redesign would also replace the sheet-on-canvas grammar.
   - *Command:* `/impeccable distill`, `/impeccable layout`.
3. **[P1] [refine] The board is a form, not a board.**
   - Every card carries a native stage `<select>` and an unlabelled `dd/mm/yyyy` date input.
   - Columns clip with no scroll cue (Offer is off screen at 1440px).
   - Ring text is 9.3px, and the nav highlights "Jobs".
   - *Fix:* show the stage and follow-up as text, with a menu on demand. Make columns fit or show a scroll cue. Use one ring size.
   - *Command:* `/impeccable polish tracker`, `/impeccable adapt tracker` (the EVO-14 scope).
4. **[P1] [refine] It breaks the owner's "calm, no gamification" commitment.** *(Superseded in round 2: the owner now wants full gamification. What still applies: today's streak resets to zero and pushes volume ("Do one thing today to keep it"), and confetti fires generically. Rebuild both under the shared game rules in `decision.md`.)*
   - There's a "1-day streak … Do one thing today to keep it" (`today/GoalCard.tsx:72-77`).
   - Confetti fires on goal, queue-complete and document events (`ui/Confetti.tsx`, used in 3 places).
   - "Small wins" uses green chips.
   - *Fix:* remove the streak and confetti, and say progress plainly ("5 applications this week").
   - *Command:* `/impeccable quieter today`.
5. **[P2] [world] No signature: the app is quiet but generic.**
   - Colour appears only as the terracotta button and stage dots.
   - The fit breakdown uses 4 arbitrary hues (red, blue, violet, teal) that carry no meaning across the app.
   - The monogram tiles are the only "identity".
   - *Fix:* either commit to a signature move inside the current world (for example, fit and stage share one meaningful scale), or pick a new world (see `decision.md`).
   - *Command:* `/impeccable colorize`, or the new-work flow.

## Persona red flags

- **The owner on a phone, 2 minutes at a bus stop.**
  - Opens the PWA and lands on Jobs.
  - Taps Triage. The Google banner takes 120px above the deck.
  - The deck card cuts off the fit bars and the posting text at 390px, so reading the posting needs another tap ("Read posting & deep analysis").
  - Skip and Save are large and reachable, which is good.
  - After the queue: confetti.
- **The owner at the desk, tailoring one application.**
  - From Today, "Ready to apply" leads to the job page.
  - The Documents tab is the 4th tab. Overview opens on a fit breakdown already seen in triage, then the description, tags, notes, details and archive: 6 sheets before any action.
  - The single next step for an application ("tailor documents", "log applied") isn't stated anywhere on the job page.
- **Power user (keyboard).** Strong in Triage (J/K/X/S, ⌘K). The job page and board have no visible shortcuts, and stage changes on the board need a mouse on a native select.
- **First-timer (a household member).** The onboarding wizard is linear and skippable, which is good. But Files and Settings ask them to set env vars (`GOOGLE_DRIVE_*`, `LINEAR_API_KEY`, `GOOGLE_MAPS_API_KEY`), which only the admin can do. They'll stall there.

## Per-surface notes

| Surface | Score /4 | Top issues |
|---|---|---|
| Triage (deck) | 3 | The best surface. The Google banner eats the top of the phone screen. The card crops fit and the posting at 390px. Four icon buttons (add, list, history, filters) sit above the deck at equal weight. The dock's green/red fills are the loudest thing in the app, and in dark mode the mint Save button glares. `bounce-easing` on card exit |
| Triage (list) | — | Reviewed from code only (`TriageList.tsx`); the low-score pill is under 4.5:1 per the EVO-12 audit (C6) |
| Today | 2 | 3,262px on a phone, 11 sheets; streak and confetti; the goal form sits inside the dashboard; "Saved to · Offer" wording; the chart uses accent fill only for "Now"; the funnel is useful but at the bottom; h1 → h3 |
| Jobs list | 3 | Clear rows. But 4 count tiles duplicate the filter. The "All jobs" tile is the selected state, with an accent border that looks like an input. The score ring repeats in every row (with real scores this would be noisy). No column for next action or follow-up |
| Board (`/tracker`) | 2 | See issue 3 |
| Job page | 2 | 6 sheets; tabs below the fold on a phone; Overview repeats the triage fit; the destructive "Delete permanently" sits beside Archive; no next-step line |
| Fit tab | 2 | Rendered (both themes). Repeats the triage score a third time. "Deep analysis" is split across two sheets: one holds a button, the other an empty-state line |
| Activity tab | 2 | Rendered at phone width: **3,079px**, 6 stacked form sheets (next step, timeline, contacts, threads, email draft, calendar reminder). A chip row jumps between them, which confirms that the page is too long. The email draft is a full form inline. It's honest ("you send it from Gmail") but heavy |
| Documents tab | 3 | Rendered (dark). The strongest trust copy in the app ("Instructions … are never used as facts", "Earlier Docs are never changed"). One full-width primary. The title "Tailor Resume & Cover Letter" is in Title Case |
| Files | 2 | A mixed bag of shortcuts, docs, rules and reports; env var instructions; two chips under 4.5:1; "Profile loaded" vs "0 of 2 in Google Docs" read as contradictory |
| Sources | 3 | A clean empty state. "Scan all" is a disabled primary in accent while "Add source" is secondary: the one primary action on the page is the disabled one |
| Settings | 2 | One 4,000px page mixing preferences, rules, an AI stats readout and integrations; colour bars on the rule sections; nested cards on a phone; ~107-character lines |
| Shell | 2 | The banner on every page; the phone tab-bar choice; "Career OS" wordmark in plain text; the Jobs/Board split across routes |
| Onboarding, dialogs, palette | — | From code only: the wizard re-uses the full `SourcesView` and `RulesSection`, so step weight varies wildly. Needs a rendered pass |

## Cross-cutting scores (0–4)

| Theme | Score | Note |
|---|---|---|
| Information architecture | 2 | Wrong landing page; setup surfaces in the phone tabs; Jobs/Board split |
| Consistency | 2 | Native vs Base UI controls; three count-tile styles; four ways to add a job |
| Density | 2 | Too sparse on phone dashboards, while the board crowds form controls into cards |
| Mobile | 2 | Triage works well. Everything else is a desktop page narrowed to fit |
| Accessibility | 3 | Strong base; two contrast misses on tints, heading skips, 9px ring text |
| Copy | 2 | Plain and sentence case, but env vars, internal jargon and odd phrasing remain |
| Identity | 1 | Tidy but anonymous; no signature move |

## Summary for the decision

- **Most of the P1 issues are [refine]**: IA, the board's controls, gamification, and contrast/headings. They are fixable in the EVO-12 world and are already in EVO-13/14 scope.
- **Two are [world]**: card soup as the page grammar, and no signature. A refinement can reduce card soup. Only a new or extended world gives the app its own character.
- **So the real choice is whether identity matters enough to pay for a new world.** `decision.md` weighs this.
