# Rebuild goal: the reference every loop cycle is judged against

Set by the owner on 2026-12-09, from a grilling session. This replaces the "tactile and calm, warm paper" direction and the old screen and word set. Nothing from the original app's design is reused: new terms, new screens, new look. Product principles from the charter and ADRs stay (evidence before claims, the human decides, nothing is auto-applied), and so do data-model names; only what the UI shows is renamed.

## WaterLine, 2026-12-11 (the owner's redesign; supersedes the look below, keeps its flow)
The app opens on a sea instead of a list: one world you sail sideways and dive down through, in a cozy fishing-game look, with the same data as the screens below and nothing the API did not return. The owner's design (in Framer, sample data only) has nine places: Port, Shore, Surface, Out at sea, Horizon, Sky, Shallows, Deep and Seabed. The build (`web/src/app/world/`) has all nine:
- **Sky:** the market's weather, over the Surface. A tide almanac counts new postings a week for eight weeks, this week in amber against the dashed line of a usual week (the average from the first week that brought any), and the heading calls the week low, usual or high (a fifth either way is still usual). Below it, the mist counts the postings not read yet that still wait on you. The weather never moves your line. Counts come from the jobs the app loads; when that is not all of them, the almanac says the real counts may be higher.
- **Port:** your gear. Each building is a sign that opens what it holds (job boards, the accent in the lamp room, the tailored CV, the cover note, your facts, the day's AI allowance as ice, Scan now, Run extraction).
- **Shore:** where your applications stand. Stakes count Sent, Replied, Call and Offer; footprints run to the furthest; the newest reply washes in as a bottle.
- **Surface:** your line. The best four openings at 65 or over float as cards; a tap reels one onto your deck, where you put it in the hold (shortlist) or throw it back (skip).
- **Out at sea:** what you sent and nobody has answered yet (stage applied), as bottles drifting out on the current, the most recently moved nearest, four at most. A bottle whose follow-up date has come is due a nudge: it rings amber, and the one due longest sits on a card on top. Its logbook holds the plain nudge to copy (the same text as the session's); copying it sets the next follow-up a week out, with undo.
- **Horizon:** a bottle quiet for four weeks with no follow-up date still to come leaves Out at sea and reaches the edge, by a bell buoy. The one quiet longest asks one question: keep waiting (a follow-up date two weeks out, which sends it back out to sea) or let it go (closed). Either one can be undone on the card.
- **Shallows:** openings just under the line (50 to 64). Each sits on a stone, the requirement that holds it under.
- **Deep:** under the Shallows, the openings matched 1 to 49. The twelve closest to rising are read for their stones, and the stones are gathered into weights: up to four requirements, each saying how many jobs it holds under and, in plain words from what your facts cover, whether it is a must-have you miss, a stretch, or a nice-to-have. A weight opens the list of the jobs it holds, each a tap from its posting, and points to your facts. Jobs where nothing was found holding them hang on no weight.
- **Seabed:** what you let go, resting by a wreck under the Deep: sent applications that closed (the latest first, with the day each closed) and jobs you passed on (the newest first; ones you removed from your list are not here). Four lie on the floor as cards and the rest are counted. Nothing here asks anything of you. A card opens its logbook; one you passed on can be brought back to wait on you again, with undo.
Light follows the owner's clock in four palettes (dawn, day, dusk, night) or is set by hand on the chart. Travel is slow on purpose but never in the way: about 1.33 s from one place to the next (the owner cut it from 2 s on 2026-12-11 because it blocked them), any drag or key takes over at once, and reduced motion jumps. Today, Search and the session stay as the plain lists, one tap away on the chart.
## Current direction, late 2026-12-09 (supersedes everything below where they conflict)
Reached over three prototype rounds after the third grilling. The working prototype is in `docs/design/prototype/`; `docs/design/handoff.md` says how to run it and what comes next.
- **Flow: briefing plus one at a time ("4 plus 2"), not a checklist.** The owner pushed back on the Things-style list (it makes you choose the order and turns a job search into chores). Home is a **morning briefing**, "Since yesterday.": a few lines on what changed, each with one action. The widget and the morning notification show the same lines. One **Start** button runs a **one-at-a-time session** through whatever needs the owner (decide an opening, confirm and send an application, nudge a quiet one), about two minutes, with a progress bar, "Done for now" to leave at any point, undo on every step, and a finish card ("All clear.", tiles for decided, sent, nudged; "Tomorrow starts fresh."). A **status board** (Flighty-style, one line per application, grouped Needs you, Waiting on them, Closed) sits one tab away. Places: Today and Search in the bottom bar; You (settings) from the top corner.
- **Look: direction A, one loud colour on a calm ground.** White ground, big black display headline with one word in the accent, one accent colour used for what is yours to do or just done. The accent is **chosen by the owner from a palette of twelve** in settings (cobalt default; ultraviolet, emerald, tangerine, chartreuse, sky, red, rose, teal, gold, plum, graphite), saved on the device. Each accent has a fill, an ink for text on it, a darker text tone for use on white, a tint and a deep edge; every pair is checked at 4.5:1 or better. The strip tints from the accent (covered solid, stretch as a short tinted bar, missing as a hatched outline).
- **Depth: flat at rest, alive on touch.** The solid 3D keys were too heavy; fully flat was too calm. Pressable things sit on a thin 4px edge (the accent's deep shade under the primary button, light grey under the rest), sink onto it in about 60ms when pressed and spring back on release. Selected things rise (the scrubbed strip bar, the chosen swatch). No cast shadows beyond one soft lift under a raised bar.
- **Personality is concentrated, not spread** (from the award-winner study in the research digest: Not Boring Habits puts six or seven layered effects into one checkbox and leaves other controls ordinary). The big moments are: **hold to mark sent** (the screen floods with the accent, "Sent." with a burst), Pursue (the strip hops), ticks (pop, tilt, drawn check), the finish card, and the **finger scrub along the strip** (each bar rises under the finger with a haptic tick and the readout explains it; the owner singled this out as a personal touch to keep). Smaller: the bottom-bar highlight slides between tabs, briefing lines rise in on open, board rows tint and shrink when pressed.
- **Reduced motion** turns all of it into instant state changes.

## Third grilling, 2026-12-09 (supersedes conflicting points below)
The owner judged the strip prototype "okay" but not what they vibe with: it **feels like a web page**, is **too plain with no delight**, and has the **wrong flow and screens**. Decided:
- **Model to emulate:** Things 3 (satisfying to use; ticking things off is the reward) plus Not Boring apps (one bold physical object). Personality comes from form and feel, not from words.
- **The object:** keep the strip (one segment per requirement of an opening), but make it a **physical object**, not a flat bar. Material to be picked from mocks.
- **Flow:** **one list, Things-style.** Everything is an item: decide this opening, send this application, follow up. Places like Today, Upcoming, Later. Details open as sheets. Home is that short list. This replaces the earlier tab set; its place names are retired in favour of the plain-word set (`handoff.md`, step 8).
- **Rhythm:** mostly ambient. The app works in the background and pings when something needs the owner.
- **Phone presence:** installed web app with notifications, plus a **Scriptable widget** for the home and lock screens, reading the API with one Access service token (owner approves the token). A native SwiftUI app stays possible later; it is not v1.
- **Small wins:** the owner wants small, meaningful wins that don't eat time. A win takes **about 2 minutes** (clear today's short list). Progress is **daily, resets, no guilt**: no streaks, and a missed day leaves no trace. The two payoff moments are **clearing the list** and **sending an application**, which must feel like a real event.
- **Words:** no invented jargon. Two earlier names for facts and for the frozen copy failed because the screens never said what they were; every term must explain itself or be a plain word.

## End product, in two phases
1. **Prototype.** A full clickable phone prototype, synthetic data, published as a link. Loop until the owner signs off.
2. **Real app.** Rebuild the signed-off prototype in `web/` against the real API, screen by screen, each as a small PR. Phase 2 starts only on sign-off.

## v1 scope (all must work end to end in the prototype)
- **Decide:** decide on new openings. The count of asks backed, every ask accounted for, Pass, Later, Pursue, undo, and the Filtered list with a one-tap "the filter was wrong".
- **Opening:** the posting with the owner's facts marked into it, plus pay, place, freshness and the filter trace.
- **Applications and papers:** stages, silence handling, the frozen copy of what was sent at Applied, and papers where each claim is vouched for before approval.
- **Facts, sources, usage:** facts and open questions; the new-company screen pile and source toggles; the free-tier usage panel.
Also needed to make those usable: a home view (Today), and setup.

## Look
- **Feeling:** premium craft and energised, based on the award-winning apps (see Voice). Confident, not cute; warm through care, not jokes.
- **References:** award-site editorial (big type, bold colour fields, strong grids, motion with intent) combined with warm and tactile (Things, Craft, Arc). The owner named the Awwwards references; use the tools they listed (Hallmark custom path, unslop, modern-web-guidance, Awwwards MCP when connected, Astryx as a candidate for phase 2).
- **Hard nos:** rounded-card stacks; dark mode as the default (light is default, dark is a setting). Not banned, but Hallmark's own spent list still applies (cream with clay, neon on near-black, and so on).
- **Type:** one self-hosted, open-licensed display face for titles and large numerals; system font for body. No font CDN (every asset sits behind Access).
- **Motion:** rich throughout: shared-element transitions between screens, springy sheets, some scroll choreography. Repeated actions (Pass, Later, Pursue) stay near-instant; reduced-motion is always honoured and gives a cross-fade.
- **Showcase:** it must hold up equally on engineering rigour, design taste and daily usefulness.

## Target
- **Device:** iPhone on **iOS 27** (the owner's phone, confirmed 2026-12-09), a recent Pro model, as an installed PWA. Newer Safari features (anchor positioning, scroll-driven animation, view transitions) are allowed behind feature checks. Phone first, tablet second, desktop third. WebKit's iOS 27 notes are to be read before the first real build; the iOS 26 findings in the research digest are the floor.
- **Relation to the system look: own look, system feel.** Own colour, type and layout, but native-feeling motion, sheets and gestures. The app does not imitate Liquid Glass: no translucent bars over content that could hurt contrast (Nielsen Norman Group's critique of iOS 26: text over busy backgrounds, floating controls that obscure content). Solid surfaces with enough contrast, so the user's Liquid Glass transparency setting never affects legibility. Apple's 2026 Design Award winners rewarded native integration; a PWA cannot match that, so identity is the aim instead.

## Voice
Revised the same day: the owner said asking for "life" was an exaggeration and that it can turn cheesy fast. The feel is based on the award-winning apps, not on a personality. Restrained, specific and confident, with warmth coming from precision and care rather than jokes. Anchors, all from Apple's pages the research opened: Primary (won "without once resorting to sensationalism"), Flighty ("almost boringly obvious", calm when things go wrong), Tide Guide and Moonlitt (clear, craft-led, easy onboarding), grug (one light touch of character, kept to a single place).
- Plain, concrete words. A fact in every line, no filler, no exclamation marks, no emoji.
- At most one small moment of character per screen, and none on rejections, gaps or errors, which are stated plainly and kindly.
- The count, the reason and the action are always plain.
- Tested at milestone 2 for whether anything reads as cheesy or wears thin.
This replaces the previous "warm and alive" voice. The "dry and exact" default was too cold; the target sits between: calm, confident, a little warm.

## Volume adapts
The owner's application volume varies by week. The app must show a light view when little is due (a short, calm Today) and a fast view when the queue is heavy, without the user switching modes. Hand-set targets (applications per week) are optional, never a score.

## Rubric (every cycle, every route, at 390 by 844 and again at 430 by 932)
**Floor, never waived (these protect the owner as much as the design):**
- Text contrast meets WCAG 2.2 AA; visible focus on every control; no horizontal overflow; reduced motion has a fallback; every colour and font through a token; no invented facts on screen.
- Hallmark `sloplint --scope app`: 0 FAIL, 0 REFLEX unless waived on the record with a reason.
**Pragmatic bar (waivers allowed with a written reason):**
- Touch targets at least 44 px; text at least 14 px except short labels; keyboard reachable.
- No console errors; no layout shift on load.
- Performance and size are guidance in phase 1 and become checks in phase 2 (target: first-route JS about 150 kB gzip).
**Design bar, judged from screenshots:**
- One strong idea per screen; clear hierarchy in two seconds; the primary action sits in the thumb zone.
- All four states exist where data loads: loading, empty, error, full.
- Nothing reads as AI-generated: no purple gradients, glow, emoji icons, tracked-caps labels, eyebrow labels, identical rounded cards, or filler copy.
- The unslop audit finds nothing it would change.

## Target browser: Safari (WebKit), decided 2026-12-09
On iPhone every browser, Chrome included, runs WebKit, so the app targets **Safari/WebKit only** and is tested there. Chrome is not a target. A feature is used only if shipping Safari supports it or it has a fallback, and the check is made against WebKit's own docs (webkit.org feature posts, Safari release notes), not Chrome's. Example from the first check: `<dialog closedby>` had not shipped in Safari, so the click-outside fallback carries light dismiss; the hidden-switch haptic trick is reported patched out since iOS 26.5, so haptics are an enhancement only.

## Reference checks, every cycle
The owner asked that each cycle check its work against outside references, not taste alone. For each new pattern or screen, consult and cite at least one from each that applies:
1. **Platform docs:** WebKit feature posts and Safari release notes for anything the code relies on; Apple's Human Interface Guidelines for the interaction (sheets, lists, buttons). The guidelines render with JavaScript, so read them through a WebKit render, not a plain fetch.
2. **Design principles:** well-written principles (Apple's guidelines, Nielsen Norman Group, the modern-web-guidance guides) for the specific pattern.
3. **Award winners:** what the relevant Apple Design Award and Awwwards winners actually do for the same job, as inspiration, never copied.
4. **Design libraries:** how a good, maintained library builds the same component (for example Astryx, Radix), for behaviour and accessibility, not looks.
Findings go in the cycle's short list, with the source named, and anything that changes the design is fixed in the same cycle.

## How a cycle runs
1. Build or change one screen or flow.
2. Run the reference checks above for what changed.
3. Run the flow in **WebKit** (Playwright WebKit with iPhone device profiles, at the Safari-with-toolbars and larger iPhone sizes). Screenshot every place and sheet. Run the checks (overflow, targets, text size, console errors, contrast) and `sloplint`. Chrome DevTools is only a secondary inspector.
4. Compare to this file. Write the findings as a short list. Fix. Repeat until the rubric passes for that round.

## Judging
Both: the automated rubric runs every cycle, and the owner is shown the result at fixed milestones, not every round:
1. **Look settled:** the direction, type, colour and the three or four key screens.
2. **All screens drawn:** every v1 screen exists with all four states.
3. **Flows working:** every v1 flow works end to end with undo and error paths.
Each milestone is a published link with screenshots and the rubric result. The owner approves or redirects before the loop continues.

## Open points to settle at the first milestone
- The exact direction. The two references pull apart (editorial boldness against warm tactility); the first milestone shows two derived looks side by side and the owner picks.
- Names for the app and its screens: settled by the plain-word set in `handoff.md` (step 8, the words pass).
- Which display face (candidates must be open-licensed and self-hostable).
