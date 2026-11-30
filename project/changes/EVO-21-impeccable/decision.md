# EVO-21 decision guide: refine or redesign (2026-11-30)

**Status:** **Decided 2026-11-30: B2 Contact sheet**, gamified under the shared game rules. The world PR lands before EVO-13 (owner). Proposed as EVO-22. Round 1 is kept below for the record. The comps live on a private page (link in the PR).

## Round 2 (owner feedback, 2026-11-30)

The owner made **full gamification** a product commitment (`PRODUCT.md`, Brand Commitments) and asked for a deeper search. Changes:

- **Criteria:** "Calm, no gamification" is replaced by **"Momentum: the game done well"** (still 15%).
- **One shared game:** every direction uses the same rules, so none scores higher just for having a game.
  - XP: a triage decision +1, a follow-up +5, a tailored application +10, an interview logged +15.
  - Replies and offers are milestones with no XP, because they're outcomes the owner doesn't control.
  - A daily run with one rest day a week; a missed day pauses it rather than resetting it.
  - Levels and a weekly goal.
  - Celebrations stay short, become a static stamp under reduced motion, and never fire on a rejection.
- **Search:** my own seven candidates were re-derived for a game, and impeccable re-rolled twice (`--reroll 1`, then `--reroll 2 --register bolder`, with `IMPECCABLE_NO_TELEMETRY=1`). Each re-roll removes everything already shown.

| Direction | Source | Weighted |
|---|---|---|
| **B2 · Contact sheet**: film-strip queue and pencil marks; days as rolls, XP as exposures, a level as a stamp | Round 1 pick, reworked | **3.85** |
| **L · League season**: a table of your own weeks, a form guide for the last 7 days, the next action as the "next fixture" | Roll 1 assigned (grounded #5) | **3.80** |
| **K · Climbing board**: jobs graded V1–V6 by reach, a logbook with a grade pyramid of applications sent, sessions as the run | Impeccable's pick (grounded #1) | **3.75** |
| A2 · Refine + game: the EVO-12 world with an XP bar, a run chip and a level | Incumbent | 3.50 |
| D · Datamatics: black and white, activity as a barcode, mono numbers | Bold roll lead | 3.35 |
| M · Metro tiles: flat live tiles, giant lowercase | Bold roll, competitive | 3.15 |

Criterion scores (speed 25, desk 20, trust 15, momentum 15, identity 15, cost 10):
- B2: 5/3/3/4/5/2
- L: 4/4/3/5/4/2
- K: 4/3/3/5/5/2
- A2: 4/4/3/3/2/5
- D: 3/3/3/4/5/2
- M: 4/3/2/4/3/2

**Grounded candidates, round 2 (resonance order):**
1. Climbing gym route board → K
2. Trading-card binder
3. Merit-badge sash
4. National-park passport
5. League season → L (assigned)
6. Railway timetable
7. Letters and postmarks

The "RPG character sheet" is the rut and was excluded.

**Challenger verdicts:**
- **Plain roll:**
  - Vertical video feed: competitive on phone speed. It's a layout, so it's offered as a Triage layout for any world and left for EVO-13 to test.
  - Declined, with what was kept from each:
    - airport yellow signage: the weekly goal is highlighted on every screen;
    - cassette J-card: a session as a timed "side A";
    - developer console: destructive actions get space;
    - centre-rail reference page: sources in the margin;
    - variable-font specimen: one strictness slider.
- **Bold roll:**
  - Datamatics leads → D; Metro tiles competitive → M.
  - Declined, with what was kept from each:
    - character-goods catalog: company name plates;
    - star atlas: fit as dot size;
    - zoo guide map: flat colour areas;
    - lexicon page: rank entries by how much detail each gets.

**Round 2 reading:** B2, L and K are within 0.10 of each other. They differ in the kind of game:
- **B2:** a craft record, fastest on the phone.
- **L:** you compete against your own past weeks, best at the desk; it can sting in a slow week.
- **K:** honest grading of how far a role reaches past you; it's the most specific to job hunting but adds vocabulary.

B1 and B3 from round 1 rescore to 3.60 under the new criteria.

---

## Round 1

## The finding in one line

The app scores **25/40 ("Acceptable")** in `critique.md`. Most of its P1 problems are fixable in the current look; the one that isn't is **identity**, which scores 1/4. So the decision is whether a world of its own is worth one extra PR plus a signature component per mode.

## What "right" means here (from PRODUCT.md)

| Criterion | Weight | Why |
|---|---|---|
| Decision speed on the phone | 25% | Core job: decide fast, phone-first |
| Scanability at the desk | 20% | Act on few: read a job, tailor, track |
| Trust is visible | 15% | Local-only AI, grounded content, confirmed writes |
| Calm, no gamification | 15% | A binding brand commitment |
| Identity of its own | 15% | The critique's weakest score |
| Cost and risk | 10% | Single owner, many open EVO tracks |

The weights are a proposal. Changing them can change the order.

## The baseline (in every option)

These are the critique's [refine] fixes. They are world-independent, and most are already EVO-13 or EVO-14 scope:

- **Land on Today.** Today becomes a short "next decision" page whose one primary action is Triage.
- **Phone tabs:** Today · Triage · Jobs · More.
- **The Google banner** becomes a header status line.
- **Split pages:** Settings into sections, the Activity tab into a next step plus a timeline.
- **Remove the streak and the confetti.**
- **Board:** stage and follow-up shown as text with a menu on demand, and a scroll cue for the columns.
- **Accessibility:** fix the 2 contrast pairs, the heading skips and the 9px ring text, and drop the bounce easing.
- **Setup copy:** replace env var instructions with actions; only the admin sees setup.

## Options

Each comp is the phone Triage screen, light and dark, with the baseline applied and the same synthetic job.

### A: Refine ("the quiet desk", EVO-12 world)
- **Keeps:** tokens, contract, tests, the system fonts.
- **Adds:** a signature inside the current world. Fit and stage share one scale, the triage card is the one sheet on screen, and the Skip/Save colours are neutral and accent rather than red and green.
- **Cost:** the baseline only. **Risk:** stays anonymous, close to the category standard with warmer materials.

### B1: Ticket (boarding pass), assigned by the roll
- **World:** card-stock ground, an ink-blue shell bar, one signal colour (red-orange in light, amber in dark), a condensed display face for codes.
- **Signature:** every job is a pass with a stable code (`NWC-0412`) and a perforated stub, and the pipeline reads as an itinerary (FOUND → … → OFFER).
- **Raises from declined challengers:** the focused item lifts and the next dims (streaming wall); a stable short code (catalog sleeve); a fixed column grid on the ticket (Crouwel).
- **Cost:** baseline, plus a world PR (tokens, contract and tests, self-hosted fonts), plus ticket and stub components.
- **Risk:** reads as a travel costume; the codes can feel like jargon; the coloured shell needs a contract change.

### B2: Contact sheet (darkroom), impeccable's pick
- **World:** photo-paper white or a darkroom near-black, film-black rebates, mono edge codes, one grease-pencil red used only for selection marks.
- **Signature:** the queue is a film strip. Saved frames get a hand-drawn red circle and skipped frames an X, and the current frame's score is circled. The verdict is the mark.
- **Cost:** baseline, plus a world PR, plus film-strip and pencil-mark components.
- **Risk:** red means "selected" here, so status red ("bad") must move to a different hue across the app. The comp's dimmed frames failed contrast and were fixed by changing the background, not opacity.

### B3: Line (transit diagram), the competitive challenger
- **World:** a white or midnight-enamel ground, a midnight shell bar; the existing stage hues become line colours.
- **Signature:** every job sits on one Found → Offer line.
- **Cost:** baseline, plus a world PR, plus a line component (it reuses the stage hues).
- **Risk:** weakest on the phone. Six station labels don't fit at a readable size; the comp's are about 9.5px, which the detector flagged. It is strongest for the board and Today.

### Category standard (not recommended, always available)
A straight, well-crafted tracker in the style of current productivity apps: neutral grey, one blue accent, a kanban and a list. Option A is already close to this.

## Scored comparison

| Criterion | Weight | A | B1 | B2 | B3 |
|---|---|---|---|---|---|
| Decision speed on the phone | 25% | 4 | 4 | 5 | 3 |
| Scanability at the desk | 20% | 4 | 3 | 3 | 5 |
| Trust is visible | 15% | 3 | 3 | 3 | 3 |
| Calm, no gamification | 15% | 5 | 3 | 4 | 4 |
| Identity of its own | 15% | 2 | 5 | 5 | 4 |
| Cost and risk (5 = cheapest) | 10% | 5 | 2 | 2 | 2 |
| **Weighted** | | **3.80** | 3.45 | **3.85** | 3.60 |

Scores are the reviewer's 1–5 judgments, not measurements. A and B2 are effectively tied.

## How the redesign directions were chosen (auditable)

impeccable's `concept-seed --scope direction --mode operate` was run once (seed reference `seed:750f9b4c2a0a0d63`; catalog fetched from impeccable.style; no telemetry ping sent).

**Seven grounded candidates, in resonance order:**
1. Darkroom contact sheet → B2 (pick)
2. Letters and postmarks
3. Railway timetable
4. Boarding pass → B1 (assigned)
5. Library index cards
6. Field notebook (close to the incumbent)
7. Newspaper classifieds (the rut)

**Challenger verdicts:**

| Challenger | Verdict | Why / what was kept |
|---|---|---|
| Transit diagram | Competitive | Wins on pipeline clarity → B3 |
| Streaming title wall | Declined | Kept: focus lifts, the rest dims |
| Catalog sleeve | Declined | Kept: stable job codes |
| Japanese high-density web | Declined | Kept: denser desk lists |
| Crouwel grid specimen | Declined | Kept: a fixed column grid |
| Split-flap board | Declined | Its motion fights the calm. Kept: rows ranked by time |

## Notes

- **Comp scale.** The comps draw a 390px phone into a 310px frame, so the detector's "undersized text" on the tab labels refers to comp scale, not the real build. Every comp passed the detector except as noted under B2 and B3.
- **Fonts.** The B options use web fonts; the app's CSP needs them self-hosted.
- **What a B choice changes beyond the screens:** `DESIGN.md` is replaced, the AGENTS.md contract text changes (colour, the shell, possibly fonts), and `tokenContrast.test.ts` gets the new pairs.

## Recommendation

1. **Do the baseline now.** It's needed in every option and fits EVO-13 and EVO-14.
2. **Then choose between A and B2.** A is cheapest and calm. B2 is the direction that best fits "decide fast, act on few" and gives the app its own character, for about one extra PR plus a component per mode.
3. **The reviewer leans B2** if identity matters to you, and A if you'd rather spend the effort on EVO-10, 11 and 18.

## Open questions for the owner

- Do the weights match what you care about, especially identity (15%) against cost (10%)?
- **If B2:** is a red pencil for "saved" acceptable, given status red has to move to another hue?
- **If B:** should the world land before EVO-13 (one world PR, then Triage built in it) or after the baseline?
