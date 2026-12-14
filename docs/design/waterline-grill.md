# WaterLine grill: feel, motion, atmosphere, pieces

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

## Open questions

For the next grill session:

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
