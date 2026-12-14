# WaterLine Specification

Single source of truth for the Career OS interface (`apps/web/`). Replaces the earlier prototype notes and multi-era logs preserved in `docs/design/archive/`. Product principles stay unchanged: evidence before claims, the human decides, nothing is auto-applied, and nothing appears on screen unless the API returned it.

## 1. The Sea (`/` — `apps/web/src/app/world/`)

The app opens on one navigable nautical world arranged on a cross (horizontal row: **Port — Shore — Surface — Out at sea — Horizon**; vertical column through Surface: **Sky — Surface — Shallows — Deep — Seabed**):

- **Sky (`Surface` +1 up):** Market weather. An 8-week tide almanac bars new postings per week (amber for this week against the usual dashed average; low/usual/high within a fifth), and drifting mist counts unread postings (`matchScore === null`). Counts reflect loaded jobs.
- **Port (`x = 0`):** Settings and controls. Each building opens its logbook sheet: Chart room (job boards), Lamp room (12-accent switch + beam sweep), Sail loft (tailored CV), Writing desk (cover note), Tackle shed (your facts), Ice house (today's AI Neuron allowance left), Net rack (Scan now), Sorting table (Run extraction).
- **Shore (`x = 1`):** Application milestones. Stakes count Sent, Replied, Call, and Offer; footprints run to the furthest stage reached; the newest reply washes ashore as a tappable bottle.
- **Surface (`x = 2, y = 0` — Home):** Your fishing line. The best four open postings at `>= 65` float as cards (`SLOTS`); tapping reels one onto your deck (`CatchLog`) to move into the hold (`shortlist`) or throw back (`skip`).
- **Out at sea (`x = 3`):** Applied applications waiting on a response (`stage = 'applied'`), drifting out as up to four scaled bottles (`SEA_SLOTS`). Bottles due a follow-up ring amber; the oldest due nudge sits on a card above (`Sea.tsx`), copying the plain nudge and moving the follow-up a week out (with undo).
- **Horizon (`x = 4`):** Bottles quiet for four weeks (`>= 28` days) with no future follow-up reach the bell buoy. The one quiet longest asks one question: keep waiting two more weeks (`+14` days back to sea) or let it go (`closed`), both undoable on the card.
- **Shallows (`y = 1`):** Open postings just under the line (`50`–`64`), each anchored by a tappable stone naming the top missing or stretch requirement (`stoneOf`).
- **Deep (`y = 2`):** Open postings matched `1`–`49`. The closest 12 are inspected for their stones and grouped into up to four weighted requirements (`weightsOf`), each opening its held jobs list and pointing to your facts.
- **Seabed (`y = 3`):** Let-go jobs resting beside a wreck: closed applications (latest first with close date) and skipped jobs (newest first; removed jobs stay out). Passed-on cards can be restored (with undo).

Light follows the owner's local clock in four palettes (**dawn** 05–08, **day** 08–17, **dusk** 17–20, **night** 20–05) or is chosen manually on **Your chart**.

## 2. Plain List Screens (`/today`, `/search`, `/session`)

Accessible in one tap from **Your chart** (and sharing the bottom bar on list routes):
- **Today (`/today`):** Morning briefing ("Since yesterday" pending counts), daily progress ring (`dayCount.ts`, midnight reset, no streaks), Your week recap (`YourWeek.tsx`), Start button into `/session`, and Add a job.
- **Session (`/session`):** One-at-a-time batch (`queue.ts`): Decide (requirement strip with finger scrub, marked posting, filter override), Send (cover note, tailored CV, PDF/Word export, hold-to-mark-sent flood), Follow up (plain nudge copy), all with undo.
- **Search (`/search`):** Full status board (`Needs you`, `Waiting on them`, `Closed`), opening `RowSheet` with forward-only `Where it stands`, `Interview prep` (`They replied` / `Interviewing`), and soft `Remove from list`.

## 3. Target Device, Viewport, Motion & Voice

- **Target Browser:** **iOS Safari / WebKit** (both Safari with browser bars and installed iOS PWA; recent Pro / Pro Max iPhones). Chrome is secondary.
- **Full-Bleed Phone Viewport:** Portrait/phone screens scale edge-to-edge to 100% of screen width (zero horizontal letterboxing); sky and abyss gradients extend through `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)` and sync `<meta name="theme-color">`.
- **One World:** The sky and the sea are one picture. The sky is one canvas behind the places (`skyPaint.ts`), drawn in world coordinates so the same height is the same colour everywhere and the climb to the Sky is sky all the way; the sea gradient is shared by every place in world coordinates (`Defs` in `art.tsx`, `gradientUnits="userSpaceOnUse"`). Sailing the row keeps one waterline (`WATER = 384`) through the Shore, Surface, Out at sea and Horizon; the Port keeps its quay at `PORT_WATER = 712` until the town is redrawn.
- **One moon, one sun:** By night a single big, faded moon hangs in the far sky showing tonight's real phase, with a soft halo; it slides a little with each place (about 8% of the camera's travel, trailing the camera a beat late and never against it) instead of being redrawn somewhere new. The sky is drawn only when the light changes; moving through the world only slides it. By day there is one soft sun glow in the same layer, low and amber near dawn and dusk, high and pale at noon. They cross-fade as the sun sets, never both at once; stars come in after the moon. The moon's phase is the mean lunar cycle, within about a day of the real one.
- **Your Boat:** One boat, drawn once over every place (`Boat.tsx`, placed by `boatPose`): it rides the screen's waterline along the row, leans a couple of degrees into the sail, eases down and shrinks into the Port's berth between the quay's signs, and falls away with the camera up the Sky or down the column. At the Surface it sits where the floats land (`--deck-x/y`, `--hold-x/y`).
- **Living-World Motion:** Smooth, interruptible **60/120fps** GPU-composited transitions (`motion/react` `LazyMotion`). A sign tap and a released swipe sail on the same calm travel springs (`TRAVEL`: ~1.6 s along the row, ~2 s up or down the column), easing in over a soft start and landing long with no bounce; a swipe only seeds the glide with the finger's speed. The mist between places is translucent (never an opaque wall). Zero `<feGaussianBlur>` / CSS blur on animated layers, and instant jumps under `prefers-reduced-motion`. Pulling past an end (the Port, the Horizon, the Sky, the Seabed) is held: the world gives a sixth of your pull at first, less and less after, and only as far as the place's art runs on, so you always see more of the world and never a bare edge.
- **Lantern:** Dive from the Surface and the lantern goes down your line in view, still on screen through the Deep (`lampScreenY`) and dimming as it goes (`lampLight`).
- **Voice & Craft:** Plain, concrete words with a fact in every line; no exclamation marks, emoji, sparkle badges, purple gradients, blurred card shadows, or invented facts.
- **Quality Bar:** `wcag2aa` axe clean (4.5:1 contrast, `>= 44 px` touch targets, 3 px visible focus ring, zero horizontal overflow, console/page-error free) across Safari-with-toolbars, PWA, and real-motion WebKit E2E runs.
