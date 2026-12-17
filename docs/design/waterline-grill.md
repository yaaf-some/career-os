# WaterLine grill: feel, motion, atmosphere, pieces

Before WaterLine work, read the [owner-approved A/B/C hybrid](art-style.md), inspect the [relevant boards](art-references/README.md) and check the [roadmap](waterline-roadmap.md). The hybrid governs conflicts with earlier briefs. Depth changes with distance sailed on the surface.

A running log of the owner grill sessions on how WaterLine should feel. Each answer is a decision the
build follows; open questions stay at the bottom until answered. `waterline-spec.md` says what each
place does; this file says how it should feel.

Started 2026-12-14, after PR #401 (sun light, signboards) went live and the owner recorded a walk
through every place at night.

## What the recording showed (before the grill)

- **Four moons.** Shore, Out at sea and Horizon each draw their own moon at a different spot, and the
  Surface draws the sun, so the sky body jumps on every screen.
- **Stutter between places.** During travel the camera calls `setHere()` (a React re-render), and the
  places outside the visible set switch to `visibility: hidden`, so neighbours pop in and blank strips
  show mid-glide.
- **Two speeds.** A sign tap uses the calm `TRAVEL` springs (about 1.5 to 2 s); a released swipe uses
  `SPRING` (about 0.3 s). The owner likes the tap speed and wants the swipe to match it.
- **Signs read as buttons.** The owner does not want obvious buttons: the world should lead you on.
- **Raw numbers.** Fit scores show as `82.92`.
- **Cards spill.** The Surface's cards stick out into Out at sea when resting there.

## Decisions

### Round 1: the root (2026-12-14)

- **First feel: stepping onto a quiet boat.** The world fades up slowly and asks nothing at first: the
  boat is there, the lantern already lit. Only after a beat does one thing catch your eye.
- **Touchstones: Alto's Odyssey, Monument Valley, Sky and Journey, A Short Hike and Florence.** Alto's
  gives the gradient skies, silhouettes, haze and slow weather. Monument Valley gives one composed
  diorama per screen, each element meaningful. Sky and Journey teach wordless guidance by light. A Short
  Hike and Florence give the cosy, handmade, small emotional beats in tiny touches.
- **One travel speed.** A released swipe glides like a sign tap does today (about 1.5 s across, 2 s up
  or down). The swipe only seeds the glide with your finger's momentum; it never snaps.
- **The world leads you; markers stay quiet.** Living cues show the way (a gull drifting toward the
  Shore, flotsam on the current toward the Horizon, the lantern line hanging down to the Shallows).
  Where a marker is still needed, it is a weathered part of the scenery (a post, a named buoy), quiet
  until you look for it, never a button-shaped sign.
- **One moon (owner's idea).** A single bigger, softer, more faded moon in a far background layer. It
  shifts a little with each place instead of being redrawn somewhere new.

### Round 2: motion and the sky (2026-12-14)

- **Go hybrid now.** One fixed full-screen canvas draws the sky, the moon or sun, the stars and the
  water, following the same camera spring and animation loop as the DOM. SVG stays for the foreground
  objects and the in-world cues. The glide fixes ship in the same pass: no React state changes and no
  palette easing mid-glide (the place updates when the camera settles), neighbours stay drawn but
  paused instead of hidden, and swipe and tap share one spring seeded with the swipe's speed.
  Background research behind this: `waterline-stack-research.md` (WebKit layer memory, repaint cost of
  animated `@property` colours, award sites drawing 2D worlds on WebGL planes, cited).
- **Glide feel: all four.** The camera eases in and lands long with no bounce; far layers (sky, moon)
  trail the foreground a touch so depth reads; the boat leans into travel and the lantern swings and
  settles after arrival; and at rest the camera breathes a few pixels with the swell, never parked.
- **The moon: big, faded, real phase.** About three times today's size, low contrast with a soft halo,
  showing tonight's real phase, sliding a little per place.
- **By day: one soft sun glow** in the same far layer (Alto's style). The moon fades in as the sun
  sets: one sky body at a time.

### Round 3: atmosphere, sound, words, jobs (2026-12-14)

- **Weather mirrors your search.** Calm, clear water when nothing is due; a light swell and low cloud
  when follow-ups pile up; a clear starry night after you send something. The weather is a quiet
  status light, drawn from the same API data as everything else (no invented states).
- **Sound: optional ambience, off by default.** Soft water, rope creak, a distant gull, a small bell on
  payoff moments; turned on once in the chart. iPhone web apps cannot vibrate, so there are no haptics,
  and audio can only start after a tap.
- **Words: place name and one line, no how-to.** A small place name and one sentence in the world's
  voice. Hints on how to use a place show once, the first time, and never again.
- **Jobs are small tags on the line.** A float with a small paper tag (the role, and fit as a whole
  number, never `82.92`); touching it reels the job up into the full card.

### Round 4: curiosity, density, payoff, Port (2026-12-14)

- **What surfaces on its own: all four.** A bottle washes up to the Shore or bumps the boat when a reply
  or follow-up is due. A gull lands on the mast when new jobs were found overnight, and flies to where
  they are when touched. A few fish circle the float of a high-fit job, so the best ones catch the eye
  without a number. And, rarely, pure delights with no data behind them (a whale's back, a shooting
  star, a heron on a post). Everything except the delights comes from real API data.
- **Density: up to three things that ask for attention per place**, plus scenery. The rest waits below
  or further out and is reached by moving, not by crowding the screen.
- **Send moment: the lantern flares warm and a bell rings once** (the bell only with sound on), and the
  logbook gains a line. Short and warm. The night that follows is the clear starry one from round 3.
- **Port: lit windows, labels on touch.** Buildings carry no boards. A lit window means something there
  wants you; touching a building names it and opens it. The Port splits into the planned two-screen
  Town.

### Round 5: finer details (2026-12-14)

- **Texture: flat, haze and fine grain.** Keep flat Alto-style shapes; far things go paler through
  atmospheric haze, and a very fine grain, baked once into a small tile, sits over everything like
  printed paper.
- **Everything answers touch softly.** Water ripples under the finger, the boat rocks, the cat flicks
  its tail, a window flickers. Nothing opens; it just feels alive.
- **Night: deep and dark, light is precious.** Darker than the 00:14 recording; most of the world is
  silhouette, and the lantern, the windows, the moon and the stars do the lighting.
- **Type: keep the book serif, warm it up.** The serif stays for names and headlines; tags and in-world
  labels use a small face with a handwritten feel, as if inked on the object.

### Interaction session, owner's notes (2026-12-14)

- **No fast travel.** Exploring is slow and calm; there is no jump from one place to a far one. You
  get anywhere by moving through the places between.
- **Picking a job up (rough idea).** Tapping a job's tag sends out a lure; the job then shows on screen
  in an in-game style. You can keep it (in a logbook or folder) or discard it back. How returning it
  works is not settled yet.

### Interaction round 1: the catch (2026-12-14)

- **Cast, land, hook, reel.** Tapping a tag flicks the rod; the line arcs out, the lure lands beside the
  tag, hooks it, and reels it straight up to you. No waiting and no tug: few steps, always the same.
- **The job is a wet note in your hands.** A folded paper unfolds close to you in the foreground, still
  dripping, with the world dimmed into haze behind it; the job is written on it in ink.
- **Keep: pressed in the logbook.** A kept note is pressed between the pages of a logbook that thuds
  shut. The logbook is your folder of kept jobs.
- **Return: let it sink.** You lower the note to the water and let go; it drifts slowly down out of
  sight and comes to rest on the Seabed, where it can be brought back.

### Interaction round 2: choosing (2026-12-14)

- **Push up to keep, pull down to let go.** Pushing the note up slides it into the logbook; pulling it
  down drops it to the water to sink. A faint inked arrow at the top and bottom edge shows the way the
  first time only. While a note is in your hands the camera does not move.
- **Not yet: hang it back.** Tapping the water around the note, or swiping it sideways, lowers it back
  onto its float unchanged, for another day.
- **The logbook lives aboard; the HOLD label goes.** The logbook sits in the cabin, and the cabin window
  glows warmer as it fills. Touching the cabin opens it.
- **Undo is the Seabed.** No quick undo: a job let go is brought back from the Seabed.

### Interaction round 3: logbook, sending, return, access (2026-12-14)

- **The logbook opens on an index page.** A handwritten index of kept jobs (role, company, a small mark
  for where each stands); tapping a line turns to that job's page.
- **Sending: write and seal a letter.** On a job's page, "Write the letter" shows the drafted cover note
  and tailored CV as a letter to read and adjust; you fold and seal it and apply from the posting's
  link. Sealing marks it sent: the lantern flares and the bell rings.
- **Every visit starts aboard at the Surface**, on the quiet boat; then the world shows the one thing
  that changed.
- **VoiceOver gets a plain list of places** instead of in-scene cues (where it lives: round 5).

### Interaction round 4: chart, follow-ups, bringing back, your own finds (2026-12-14)

- **The chart shows where you are and holds the quiet settings.** A map of the nine places with a pencil
  mark for you and small marks where something waits; looking only, no travel from it. Its back holds
  the sound switch, the light choice and the accent, so the world itself carries no controls.
- **A follow-up bottle opens into the logbook.** Touching the bottle that washed up turns the logbook to
  that job's page, where the drafted nudge waits.
- **Bringing a job back means catching it again.** Touching a note on the Seabed sends the lure down; it
  is reeled up into your hands as a wet note, and you choose again.
- **Your own finds come with the gull.** A job you share or paste in is carried in by the gull and
  dropped on your line as a new tag, like jobs found overnight.

### Interaction round 5: access, Horizon, weights (2026-12-14)

- **The place list is invisible, for assistive tech.** A list of places that only VoiceOver and the
  keyboard reach, first on the page and hidden from sight; the chart stays purely visual.
- **Reduce Motion: a slow crossfade.** No glide: the current place fades out and the next fades in over
  about a second, and cues and creatures stand still.
- **Horizon: last call or let it go.** Touching a bottle at the edge offers one last nudge, or letting
  it drift over the edge, which closes the application with no guilt.
- **Deep: cut a weight by adding the fact.** A weight shows what is missing and the jobs it holds; if
  you have that skill, you write it in as a fact and the jobs rise toward the Shallows. This needs the
  profile editor, which is not built yet.

### Round 6: cards and signs (2026-12-14, after PR 3 "glide and sky")

The owner walked the live build on an iPhone: the glide is smooth, but the cards and signs from
earlier PRs still stand where the grill decided they should not. This round pins what replaces them and
which order to build in. Nothing here is built yet.

- **The deck sheet goes, whole.** The owner dislikes all four parts of it: it is a bottom sheet (grab
  handle, Close button), the ruled cream paper with heavy outlines, the three buttons (Into the hold,
  Throw it back, Read the posting), and the content (a `82.92` score and a list of facts). The wet note
  of interaction rounds 1 and 2 replaces it; nothing of the sheet is kept.
- **What is written on the wet note.** The role, the company, the fit in words ("a strong match", never
  a number) and two facts that cover it, in ink. No list, no score, no buttons.
- **The posting link is a lifted corner.** The note's corner is folded; touching it opens the posting,
  like turning the note over. There is no link line and no "Read the posting" button.
- **The Port loses its eight cards.** Chart room, Lamp room, Sail loft, Writing desk, Tackle shed, Ice
  house, Net rack and Sorting table stop being cards. Round 4 stands: a lit window means something there
  wants you, and touching a building names it and opens it.
- **Stones and weights are objects in the water.** A Shallows stone or a Deep weight sits under its
  float with the requirement inked on it, small; touching it opens the note. They stop being cards.
- **Nav signs stay until the cues exist.** The "Out at sea" signboard from PR #401 is removed in the same
  PR that adds the living cues (a gull, flotsam, the lantern line, round 1), so no direction is ever
  left unmarked.
- **Build order: the catch first.** Then the Port's windows, then the stones and weights, then the nav
  cues with the signboards' removal.
- **Overscroll.** The owner finds pulling past the Port or the Horizon awkward: the places stop at their
  edge and the plain backdrop shows. The fix is to extend the Port's and the Horizon's art by about half
  a screen past each end and make the pull firmer, and to check the Sky and Seabed ends too. It is a
  small PR of its own.

A second pass the same day settled what was unclear:

- **The float tag shows the role only.** No number and no words on the tag; a high-fit job is told by a
  few fish circling its float (round 4). The fit in words lives on the note. This replaces round 3's
  "fit as a whole number" on the tag.
- **Until the full logbook exists, the cabin opens one plain index of kept jobs** (role, company, a small
  mark). Job pages, the letter and sealing are their own ticket.
- **Four Port windows light:** no tailored CV or cover-note template (Sail loft, Writing desk), new
  postings waiting (Net rack), postings waiting to be extracted (Sorting table), and the day's AI
  allowance nearly used (Ice house).
- **Port buildings open as an inked logbook-style page**, not a bottom sheet with a grab handle and a
  Close button; one paper across the whole world.
- **Assumed, not asked** (the owner can change them in the tickets): the fit words are "a strong
  match" (85 and up), "a good match" (75 to 84) and "worth a look" (65 to 74); the note's two facts are
  the first two covered requirements; touching a Deep weight lifts its jobs onto the water as the same
  small tags; each cue's data (gull to where something waits, flotsam to the Horizon, the lantern line
  to the Shallows).

Tickets (GitHub issues, `agent-brief` and `waterline` labels; one PR each, each branched off `main`):

1. [#405](https://github.com/yaaf-some/career-os/issues/405) Overscroll edges.
2. [#406](https://github.com/yaaf-some/career-os/issues/406) The catch: cast, wet note, keep or let go.
3. [#407](https://github.com/yaaf-some/career-os/issues/407) The logbook in full. Needs open question 2
   answered first.
4. [#408](https://github.com/yaaf-some/career-os/issues/408) Port windows and inked pages.
5. [#409](https://github.com/yaaf-some/career-os/issues/409) Stones and weights as objects. Builds on #406.
6. [#410](https://github.com/yaaf-some/career-os/issues/410) Living cues and the end of the signboards.
   Needs open question 6 answered first.

### Round 7: the reset (2026-12-14)

The owner reopened the design: the build so far has the direction but not the look, feel or flow. Where
this round differs from an earlier one, this round wins. Words are in `docs/glossary.md`.

- **What it is: a hobby game in front, a serious engine behind.** Being memorable beats being quick.
  Slowness is fine, routine actions included.
- **Mainstays: the boat, the sea, fishing and the logbook.** Everything else is reopened, including the
  places, how many there are, and the Port.
- **Mood: cosy aboard, uneasy beyond.** Alto's Adventure, Dredge and Monument Valley, with a "Shadow
  over Innsmouth" undertow: the boat and lantern are safe; deep water, far shores and night are strange.
- **2.5D:** painted layers with real light, water and fog.
- **Art is AI-generated with the best tools available,** held consistent by written style guides and
  studies.
- **iPhone first, iPad second.**
- **One Owner, two sign-in addresses, one set of data.** Visitors get a public Demo with made-up data.
  Other people with their own accounts are not planned.

Later the same day:

- **No Google sign-in button.** The second address is added to the Access allow list, as the first
  ticket, ahead of the redesign.
- **The Demo is a separate site:** made-up data held in the browser, with no database, AI or sign-in.
- **The style is chosen by looking,** from three style frames of one scene, before any engine work. The
  owner likes ink linework over soft colour, if it is neither gaudy nor AI slop.
- **Living light stays:** the sky follows the real sun and the weather follows the search.
- **Sound is core,** starting on the first touch, with a mute. This replaces "off by default".
- **The Demo explains how the app is secured,** backed by a threat model, runbooks and AI guardrail
  tests in the repo.
- **A passkey is asked for again** before facts or templates change or a document is approved, never for
  fishing or browsing.
- **The Harbour has three landmarks:** the Lighthouse (finding jobs), the Boathouse (the Owner's
  materials) and the Harbour office (replies and milestones). The chart and lamp colour move aboard.
- **No place is wider than the screen.** Distance is shown with depth, not with scrolling.
- **The renderer is three.js,** proven by one approved scene on the Owner's iPhone before the rest.
- **Cloudflare products are added only for a job they do:** AI Gateway, R2 for art, static hosting for
  the Demo.
- **Switch over now:** the new world replaces the current one; they are not run side by side.
- **Art is tried in Google AI Studio,** on the Owner's plan, with no API key or billing until a style is
  approved.
- **Four places, settled by wireframe:** the Boat is home; the Harbour, Open water and Below are one
  swipe away; the Seabed is a second dive under Below.
- **The style is flat shapes and haze** (frame C: the calm of Alto's and Monument Valley). Character
  comes from within the flatness, not from adding detail.
- **"Switch over now" means** the new world replaces the current one from the first change. Some job
  features may be missing until they are rebuilt: the Boat, the catch and the logbook come first.

Last answers (2026-12-15):

- **Art tools:** Google AI Studio first; Workers AI FLUX for drafts while building; Recraft to be
  examined. No API key for now (`art-style.md`).
- **Sound:** public-domain recordings for water, rope and gulls; ambient music from Google's Lyria once
  its usage rights are checked.
- **Keep a collection of style references** (`art-references/`).
- **Decision records:** ADR-043 (public Demo), ADR-044 (three.js), ADR-045 (one Owner, two addresses);
  ADR-029's passkey re-check is accepted.
- **The renderer test is the first change of the switch,** and it goes live: it is the only way it
  reaches the phone.

The plan and draft tickets, still to be confirmed, are in `redesign-plan.md`.

### Round 8: what the plan had not settled (2026-12-15)

- **Rebuild order:** the Boat, then Open water (follow-ups have deadlines), the Harbour, then Below. If
  the iPhone test fails, the change is reverted and the old world comes back.
- **Lighthouse:** job boards, scan, extraction, adding a job, the day's AI allowance, and the Sky's weekly
  posting chart and unread count.
- **Boathouse:** facts, the CV template and the cover note template. **Harbour office:** replies and
  milestones.
- **Lit windows:** the Lighthouse for unread postings, a board never scanned or a low allowance; the
  Boathouse for a missing template; the Harbour office for an unopened reply.
- **Open water** takes sent jobs, follow-ups and the 28-day "keep waiting or let go". **Below** has the
  near misses on stones (fit 50–64) above and the skill weights (fit 1–49) below them.
- **One job page:** the posting, stage, CV, letter, interview prep and remove all move into the job's
  logbook page; there is no separate sheet.
- **Carried over:** the hidden place list, the Reduce Motion crossfade, the one-time ghost finger, the
  living cues and the contrast checks.
- **Lamp colour:** three or four warm colours, amber by default, replace the twelve accents.
- **Paper:** the logbook, the wet note and the Harbour pages keep the book serif on paper.
- **Weather:** calm with nothing due; swell and low cloud with 3 or more follow-ups due, or one 7 or more
  days late; the night after a send is clear and starry.
- **Rare delights:** a whale's back, a shooting star or a heron, on about one visit day in five, at most
  once a day, never during a catch.
- **Art approval:** each Place needs a frame the Owner approves on the phone before code; the agent runs
  AI Studio from a desktop session.
- **iPad:** portrait and landscape, so scenes are painted with extra width at the sides from the next
  study.
- **Rights:** the AI art is published in the public repo; sound ships with public-domain recordings only,
  and music comes later, if its rights are confirmed.
- **Demo address:** a subdomain of the Owner's domain, never written into the repo.
- **AI Gateway:** logs and rate limits only; Guardrails off.
- **Job features** are not settled: the Owner wants them discussed and re-examined (round 9).

### Round 9: the job side (2026-12-15)

- **What the app is for:** the Owner applies to jobs through a separate, personalised Claude workflow.
  This app follows a similar flow but is meant for others to use for themselves. What that means for
  accounts and hosting is open (round 10).
- **Goal:** a few fresh, good matches each day, and an application ready to send in under ten minutes.
- **Fix the AI use:** postings are read technical titles first, newest first, and other titles when
  allowance is left. Senior and excluded titles are marked as they arrive, from every source, and can
  be brought back. These ship as their own tickets, ahead of the art and three.js work.
- **Backlog:** cut the live list down to the decent matches.
- **Also agreed:** the profile interview and a score retune, loading the CV templates, a profile editor
  in the Boathouse behind the passkey, and editing any line of the letter.
- **Images:** AI Studio only; Workers AI FLUX drafts are dropped, because job reading needs the allowance.
- **Left out:** job-alert email intake, outbound email, calendar, contacts and job notes.

### Round 10: copies, scoring and models (2026-12-15)

- **For others** means each person runs their own copy, one owner per copy, as a direction rather than
  work to schedule now.
- **The owner's location** becomes a per-copy setting and leaves the current files (history keeps it).
- **The backlog cut waits** for a decision on reworking search and scoring, since today's scores are
  what would pick the survivors.
- **Models** are re-tested, after finding what the free plan offers now.

What checking the code showed (round 11 asks what to do):

- Only the two title gates can fire: `scoring/adapter.ts` sends clearance, degree and commute as null
  and never marks years as hard, and pay is never read. The stored senior-title list is incomplete.
- There is no measure of whether the job is the right kind of work.
- A requirement outside the tag vocabulary counts for nothing, so one known tag can give full stack
  credit; unstated years give full level credit; the culture and logistics parts barely vary.
- Free-plan readers worth testing: `gpt-oss-120b` (current), `gpt-oss-20b`, `gemma-4-26b-a4b-it` and
  `glm-4.7-flash`. `glm-5.3`, `deepseek-v4.1-flash` and `inkling-2-small` need a paid billing method.
  Sources: [pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), read 2026-12-15.

### Round 11: the scoring rework (2026-12-15)

- **Rework the scoring.** Code still produces the score and the model only reads: it also pulls
  clearance, degree, years and pay, each with a quote. The kind of work is checked first, senior roles
  are filtered, missing information no longer earns full marks, and the culture part goes.
- **Interview before the rework,** built from the Owner's CV and past applications, which stay outside
  the repo.
- **Proof:** the Owner marks a sample of real postings yes or no; the labels stay private.
- **Model test** after the arrival filter ships, so job reading does not pause.

### Round 12: the interview (2026-12-15)

The Owner's facts and setting values stay outside the repo. What they decided about behavior:

- **CV and cover letter:** the Owner supplies the base files privately.
- **Clearance:** when the copy holds none, only a posting that requires one already held is dropped.
- **Degree:** "or equivalent experience" counts as met; a strict requirement is a stretch, not a drop.
- **Pay:** a posting that lists none is unknown, not a fail.
- **Remote:** a remote posting limited to a region that excludes the Owner is dropped.
- **Role families:** platform and customer-facing rank equally.
- **Labels:** roles already applied to count as "yes"; the Owner marks about 20 more instead of 30,
  mostly to find "no"s.
- **Feeds keep skipping gated titles before saving** (E1), so round 9's "marked, can be brought back"
  covers what is saved (job boards, discovered intake) and not feeds. This keeps the 2026-11-30 choice
  of less volume and no extra D1 writes. A wrongly skipped posting can be added by its link.

### Round 13: from cutouts to a living 3D bay (2026-12-16, `ADR-048`)

Live interactive prototypes compared a 2.5D parallax scene against a stylized 3D diorama, plus a v2
sculpted 3D study inspired by *Dredge*, *Sid Meier's Pirates!*, and *Creatures of the Deep*. Why W2's
five sliced PNG planes fell short: baked clouds, static water, and an unmoving creature in `below.webp`
felt like cutouts behind a bobbing boat rather than an organic game world. Decisions locked:

- **Visual craft (*Dredge* style, pure procedural `three/webgpu` + TSL):** Replace static PNG cutouts
  (`boat-night-*.webp`) and future 2D frame blockers (`W4f`–`W6f`) with sculpted procedural geometry
  (lofted flared wooden trawler, beveled Harbour cliffs/docks/boathouse/lighthouse, rotating volumetric
  beam, articulated creatures) and a dense `>= 48×48` TSL Gerstner ocean with depth transparency,
  contact foam rings, lantern pools, exponential fog, and subtle paper grain.
- **Camera framing:** Elevated zoomed-out **~28° tilted 3/4 view** so sky/horizon/lighthouse read at
  top and the whole boat, wake, buoys, and underwater shadows fit comfortably on a narrow iPhone screen;
  camera smoothly dives underwater for Below/Seabed.
- **Traversal & physics:** One continuous 3D bay linking Harbour, Boat fishing grounds, Open water, and
  Below, with wave pitch/roll, turn banking, and expanding V-wake foam (Chart/`Places` keep 1-tap snaps).
- **Fishing & diegetic UI:** Replace the bottom `.wl-water` card grid with spaced 3D bobbing buoys +
  projected paper micro-tags (`role · company`), circling fish schools, clickable warm-window Harbour
  buildings, and Open-water bottles. Tapping a buoy casts an arcing 3D line into a non-punishing
  **~1.5s *Dredge* timing-ring pulse** before opening `WetNote` → `Logbook`.
- **Day ↔ night & weather:** Full solar progression (`usePlace`) from sunny sea-glass day into misty
  lantern-lit night.

### Round 14: deep grill on scope, leviathan, pacing, controls & stack (2026-12-16)

- **Restraint + light cozy flavor:** Zero boat damage, fuel, stamina, currency, tackle gates, or catch
  failures; keep subtle cozy boat/Harbour milestones (e.g. mast pennants, deck/dock details) unlocked
  purely from applications sent.
- **The Leviathan:** Deep abyssal patrol — a large articulated 3D creature glides slowly deep in the
  trench (faint shadow by day, curving softly past reefs at night/Below and rising slightly when
  overdue follow-up swell builds; never threatening).
- **Pacing:** Brisk-but-buoyant *Dredge* cruising (~0.8–1.8s bay crossings, immediate cast when near a
  buoy, calm ~8–12s swells so text stays easy to read).
- **Split-screen phone controls:** Bottom 1/3 is a smart invisible floating joystick (subtle compass
  halo on drag) steering the boat organically; upper 2/3 handles bounded 3D camera orbit/tilt; spaced
  buoys & landmarks stay real `>= 44×44` DOM targets projected cleanly over 3D floats.
- **Tech stack:** Keep `three/webgpu` (`WebGPURenderer` + `WebGL 2` fallback) + `three/tsl`
  within the existing `420 KB` lazy chunk budget (no external `.glb` loaders needed).

### Round 15: frontier mobile-first 3D engine upgrade (`ADR-049`, 2026-12-16)

- **Upgrade engine ahead of `W4` Open water:** Split the Frontier 3D engine overhaul into two sequential PRs (`W3c` Core -> `W3d` GPU Frontier) ahead of `W4` (`#449`), keeping `ADR-048` cozy restraint intact (no hull damage, Tetris cargo grid, or local game-save divergence from D1).
- **CSP-native architecture:** Replace Web Worker SDF generation with an analytical smooth-min 2D Island SDF shared 1:1 between `sdf.ts` and `oceanMaterial.ts`, skip `vite-plugin-pwa` Service Workers (`worker-src 'none'` & Cloudflare Access compatibility), replace `tweakpane` with a CSP-safe lazy `TechInspector` (`?debug`), and stay pure procedural (`InstancedMesh`) with zero `.glb`/Wasm transcoders.
- **Tactile sailing & ocean craft:** Adopt `koota` ECS inside lazy `stage/engine/`, 3-point visual wave slope tracking, invisible `dryHullMask` deck pre-pass, boat-following `128×128` TSL ocean with cove sheltering and Beer-Lambert depth murk, Thermal DRS (`1.5 -> 1.25 -> 1.0`), `document.hidden` loop pause, `navigator.gpu` adapter probe, Screen Wake Lock, `#040d14` launch surface, and dismissible iOS A2HS hint.
- **Next waves locked:** `W3d` adds `128×128` compute wake/sonar grid, `256–512` compute bioluminescent boids, single-pass MRT half-res selective HDR bloom + ACES + vignette + OLED dithering + `1024×1024` `PCFShadowMap`, and a quiet bottom-right diegetic bay pulse button + automatic pulses; `W9` (`#454`) is amended to pure procedural Web Audio synthesis in its own focused PR.

### Round 16: WaterLine v2 world direction & local/cloud look-dev workflow (2026-12-16)

Owner review of the W7 build shifted the creative direction toward a slower, heavier, surface-only
exploratory world and established a deterministic visual look-dev loop across local and cloud
sessions. Where this round differs from rounds 13–15, this round wins:

- **Larger enclosed cliff cove, slower & heavier feel:** Expand the playable water into a larger
  enclosed cove ringed by cliffs, with slower, heavier boat handling and ambient pacing — exploring
  by sailing and doing rather than reading HUD copy.
- **Two visitable towns:** Replace the single Harbour headland with **two distinct towns** around
  the cove — one dedicated to **Settings** (boards, AI allowance, keys, app preferences) and one
  dedicated to **Content** (facts, CV/cover-letter templates, logbook/profile materials).
- **Surface-only depth progression (drop Below/Seabed):** Model water depth across the surface
  (**Shallow → Deep → Abyss**) instead of diving underwater; retire the underwater `Below` and
  `Seabed` scenes completely.
- **Real ocean intensity:** Ocean chop, swell height, and mood vary dynamically with both **weather
  patterns** and **distance from shore** (calm sheltered cove water near cliffs/towns building into
  heavier ocean swells further out).
- **Zero default cards — fishing-only retrieval:** Keep the viewport clear of floating job cards/tags
  by default; jobs are surfaced solely through simple, tactile fishing minigames on the water.
- **Local + cloud look-dev contract:** Share a single pure-TS config (`stage/engine/worldConfig.ts`)
  and deterministic `?lookdev=<preset>&t=<sec>` camera/clock freeze across local iPhone live tuning
  (`?debug` sliders + Copy Preset JSON) and headless cloud snapshots (`pnpm lookdev:snap`).

### Round 17: Featherweight Silhouettes + Frontier TSL Shading (2026-12-16)

Visual review of look-dev PNGs identified four craft gaps against `ADR-050` — blurry FBM water + stacked FXAA smear, flat-topped 7-sided cylinder rocks, circular lighthouse beam artifact, and untextured flat primitives. Locked into two sequential PRs (`PR A` 0 KB TSL/procedural overhaul, `PR B` `<= 200 KB` untextured `.glb` hero silhouettes) ahead of `#538`:

- **PR A — Crispness & Native Retina DPR (`drs.ts`, `renderPipeline.ts`):** Cap `ThermalDrsController` at `2.0×` (`2.0 -> 1.5 -> 1.25 -> 1.0`), never stack `fxaa()` when MSAA (`samples: 2`/`4`) is active, and add a subtle distance-faded edge-contour ink pass.
- **PR A — Crisp Stylized Dredge/Wind-Waker Ocean (`oceanMaterial.ts`, `swells.ts`):** Replace blurry FBM with a sharp `Shallow` (emerald/teal) → `Deep` (Prussian blue) → `Abyss` (ink navy) bathymetry ramp, stepped Voronoi cellular foam bands (`smoothstep` tight cutoff), faceted sun/moon specular glints, and synced Gerstner XZ buoyancy.
- **PR A — Procedural Terraced Cliffs + Baked `aAo` + 3-Tier Pines (`archipelago.ts`):** Delete all `CylinderGeometry` rock stacks; build subdivided ridged-multifractal terraced basalt cliffs & sea stacks with baked `aAo` vertex occlusion, glistening animated wet waterlines, striated slate/ochre walls, mossy caps, and 3-tier conifers.
- **PR A — Unified Painterly TSL Material & Narrow Lighthouse Cone (`stylizedMaterial.ts`, `skyAndBeams.ts`):** Create `createStylizedMaterial(...)` with a boot-generated `256×256` brushstroke texture (`0 KB` network), warm-key/cool-shadow split, Fresnel rim, and `aAo`; fix the lighthouse beam into a narrow `normalWorld` Fresnel-faded cone.
- **PR B — Featherweight Untextured Hero `.glb` Silhouettes (`<= 200 KB` total, 0 image textures):** Source/decimate untextured CC0 `.glb` silhouettes for the trawler, lighthouse, and town buildings, loaded via `GLTFLoader` and shaded through `createStylizedMaterial(...)`.

## Open questions (historical archive; superseded by rounds 7–17)

All 2D frame questions from round 7–8 are settled or retired (`ADR-048`). Current tickets are
tracked under `W3b` (`#526`) and `W4`–`W12` in `redesign-plan.md`.

The original round-6 list as it stood:

1. **Each place's three things**: for all nine places, which (at most) three things ask for attention,
   and what is scenery. The Sky (tide almanac) and the Shallows (stones) have no interaction decided.
2. **The logbook in full**: the marks for where each job stands, margin notes, and how the letter is
   adjusted before sealing.
3. **Exploring slowly**: whether anything rewards the trip itself (things only seen on the way), given
   there is no fast travel.
4. **Weather thresholds**: what exactly counts as "follow-ups piling up" (how many, how overdue), and
   how long the starry night after a send lasts.
5. **Delights**: how rare (once a day, once a week), and which ones.
6. **First-time hints**: what form the one-time how-to takes (a gull, a line in the logbook, a ghost
   finger) and what "first time" means across devices.
7. **The two-screen Town**: which buildings go where, and what each lit window means.
8. **Day palette**: is today's pale mint day right, or warmer or cooler?
