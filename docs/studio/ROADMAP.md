# Studio roadmap

The owner approves a stage by saying yes in the project chat or on the Studio
status issue; then the PR that marks it `active` merges. From
then on, agents work its tasks without asking again, following
[OPERATING-MODEL.md](OPERATING-MODEL.md). Only one stage of game work is
active at a time; Stage 0 (the studio itself) can run beside it.

Why a file and not only GitHub issues: every agent (cloud, Mac, Codex,
Antigravity) can read it offline from the checkout, it changes through
reviewed PRs like code, and `scripts/roadmap.mjs` can check it in CI. Each
task links its GitHub issue where one exists; the issue keeps the
discussion, this file keeps the order and the "Done when".

How to read a row:

- **Pool:** who should do it. `cloud` = needs no Mac hardware (a Claude
  Code Project thread), `mac` = Claude Code on the owner's Mac (GPU, Safari,
  iPhone, image tools), `codex` = `codex exec`, `owner` = only the owner
  can do it.
- **⚑** in the task means the owner decides. Agents prepare, never pick.
- **Needs:** task IDs that must be done first.
- **Status:** `todo`, `done` or `dropped`. In-flight and done are also read
  from PR titles carrying `[ID]`, so a merged PR finishes its task even if
  nobody edits this file.
- **Done when:** the check that closes the task. Write the test for it
  first.

`node scripts/roadmap.mjs check` validates this file; CI runs it.

## S0 · Run the studio (active)

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S0-01 | ⚑ Approve this operating model and land its PR | owner | - | done | The operating-model PR is merged |
| S0-02 | ⚑ Switch on Codex automatic code review for career-os in ChatGPT's code review settings | owner | - | todo | A new PR shows a review from Codex |
| S0-03 | Land the studio playbook (local commit 6803c31 on the Mac) with the Duet credit line corrected and the six Dec 20 frontier-scan findings logged | mac | S0-01 | done | `docs/studio/waterline-studio-playbook.md` is on main with both fixes |
| S0-04 | Reopen the toolchain survey from draft #582 through the Agent PR workflow, rebased on main | cloud | S0-01 | done | The survey is merged and #582 is closed |
| S0-05 | Record the Godot verdict (slim web build 3.7 MB, over the 3 MB bar: stay on Three.js) in `docs/research` and close draft #584 | cloud | - | done | The verdict doc is merged and #584 is closed |
| S0-06 | Babylon.js against Three.js: settled without the bench run, three.js stays | owner | - | dropped | An ADR with both runs and the decision is merged |
| S0-07 | Native iPhone engine test: not needed now; web app first, a native app last as an experiment | mac | - | dropped | A results doc in `docs/research` is merged |
| S0-08 | Make the timing-sensitive e2e tests deterministic (controlled clock instead of wall time) so flakes don't stop the loop | cloud | S0-01 | done | The e2e job passes on five reruns of the same commit |
| S0-09 | Read the last 50 merged PRs for bugs that came back and add any missing ones to REVIEW.md | cloud | S0-01 | todo | REVIEW.md lists them with the PR numbers |
| S0-10 | ⚑ After one week of the loop, review it: merges, reverts, review catches, pool usage; decide whether to widen what merges without the owner | owner | S0-01 | todo | A dated note in this file with the decision |
| S0-11 | On hold (owner, Dec 22): the Wheelhouse board moved to S7-01 | cloud | S0-01 | dropped | An e2e test with a fixture issue body shows the same jobs on the hut's chalk board, and the deployed hut shows the live issue |
| S0-12 | Cut over from Duet: replaced by the Claude Code Project coordinator (#670) | owner | S0-01, S0-11 | dropped | A decision answered on the issue lands as a roadmap PR and one task from the Mac loop is merged, before Jan 8 |

## S1 · Prove one Bellwatch voyage (done)

Closed on December 22, 2026. The voyage is built and tested in the browser.
The iPhone acceptance on [#547](https://github.com/yaaf-some/career-os/issues/547)
moved to S6, at the end, and no longer blocks later stages.

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S1-01 | Jobs one tap away: shipped in #546; the two missing checks moved to S5-01 | cloud | - | dropped | Acceptance tests pass for Jobs by keyboard without a cast, Jobs during a cast and Jobs with the renderer failed |
| S1-02 | Give the trawler momentum through a turn and a believable stop ([#552](https://github.com/yaaf-some/career-os/issues/552)) | cloud | - | done | An e2e test steers a sharp turn and a stop with a controlled clock and checks heading and speed curves; verify shots at 390, 1440 and 1920 |
| S1-03 | A forgiving fishing loop: read the water, miss, retry, catch ([#555](https://github.com/yaaf-some/career-os/issues/555)) | cloud | S1-01 | done | An e2e test completes an intentional miss, a retry and a catch, then finds the same job in the Logbook; no "dialog opened" proxy |
| S1-04 | Readable departure: no rendering failure reproduced (#648); the blur it found moved to S5-02 | cloud | - | dropped | `lookdev:snap` frames for the departure in the PR, no black flashes, renderer and render scale shown in the stats line |
| S1-05 | Mac Safari measurement: moved to S6-01 | mac | S1-01, S1-02, S1-03, S1-04 | dropped | A dated measurement note in `docs/research` with the build SHA |
| S1-06 | ⚑ iPhone acceptance: moved to the end, S6-02 | owner | S1-05 | dropped | The owner's recorded run and decision on #547 |

## S2 · Build the approved landmarks (done)

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S2-01 | Bellwatch entirely on tidal pilings ([#576](https://github.com/yaaf-some/career-os/issues/576)) | cloud | S1-06 | done | Matched concept and game shots offshore and dockside at play size, phone cost recorded |
| S2-02 | Steam trawler: a GLB shipped in #600; the design is still undecided, moved to S5-06 | mac | S2-01 | dropped | The owner picks a model; it ships as one optimized GLB with its source and provenance |
| S2-03 | Millhaven's broad working coast and public berth ([#575](https://github.com/yaaf-some/career-os/issues/575)) | cloud | S2-02 | done | Real approach and return, collision and hull contact, phone cost recorded |
| S2-04 | Sea props kit on by default (can buoy, flotsam, markers), replacing the lathe buoy and bottle ([#593](https://github.com/yaaf-some/career-os/pull/593)) | mac | S2-03 | done | The `?props=sea` flag is gone and the kit shows in every preset |
| S2-05 | The catch: a fish kit (silver school, gilded fish, a few species) in place of the stretched octahedron | mac | S2-04 | done | Fish read as fish at play size and the school stays one draw call |
| S2-06 | The leviathan: a segmented body with a head and fins in place of the octahedron chain | mac | S2-05 | done | The body keeps its glow and dusk opacity and reads as one creature |
| S2-07 | Other boats: a rowing skiff, a ferry and a moored fleet for the towns | mac | S2-02 | done | Three hulls in the towns, one atlas each, under budget |
| S2-08 | Docks and piers: plank, post and ladder kit replacing the extruded dock | mac | S2-01 | done | Bellwatch and Millhaven berths use the kit |
| S2-09 | Millhaven dressing: the kit town shipped; primitive cleanup moved to S5-05 | mac | S2-03 | dropped | No box or cylinder primitives left in `waterfront.ts` |
| S2-10 | Island dressing: pines, rock clusters and the lighthouse in place of the generated pine and faceted rock geometry | mac | S2-04 | done | Pines and rocks come from the kit and the cove cliffs keep their silhouette |

## S3 · Expand the voyage (backlog)

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S3-01 | Distance from the two towns carries the voyage from shallows to abyss ([#558](https://github.com/yaaf-some/career-os/issues/558)) | cloud | S2-03 | done | Outward and return times and navigation cues compared in a recorded run |
| S3-02 | Mood pass (#572): closed as superseded; the look is now S5-03 | cloud | S2-03 | dropped | Complete voyages in each condition, owner picks the look |
| S3-03 | Rare delights: sightings and phenomena ([#453](https://github.com/yaaf-some/career-os/issues/453)) | cloud | S3-01 | todo | Original concept art approved before each production asset |
| S3-04 | Sound ([#454](https://github.com/yaaf-some/career-os/issues/454)) | cloud | S3-01 | todo | Silence and Reduce Motion paths verified |
| S3-05 | iPad layout ([#455](https://github.com/yaaf-some/career-os/issues/455)) | cloud | S3-01 | todo | Verify shots at iPad sizes in the PR |

## S4 · Integrate the career work (active)

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S4-01 | Job search, Logbook and usable documents ([#573](https://github.com/yaaf-some/career-os/issues/573)) | cloud | - | todo | One supported fit point, one explicit gap, one grounded writing angle; both entrances reach the same document |
| S4-02 | Measure Jobs list reads on local D1 ([#574](https://github.com/yaaf-some/career-os/issues/574)) | cloud | - | done | A measurement note with the query plan and timings |

## S5 · Make the world worn and finish the voyage (backlog)

The look follows Dredge: intense, dreary, old and worn, never smooth. Field
Notes and the concept art are final, and every 3D model is still a
placeholder. New pieces are small reusable kits. Checks use iPhone portrait
in WebKit, 1440 and 1920; live iPhone testing of the voyage waits for S6.
S5-09 to S5-12 (the career track) may run beside the look work. S5-09 is a
one-tap passkey check on the phone, not a test of the game.

The world half (S5-01 to S5-08) finished on December 22, 2026; only the career
track is left here. World work continued in S8 and goes on in S9.

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S5-01 | Prove Jobs stays one tap away during a cast and when graphics fail | cloud | - | done | An e2e test opens Jobs during a cast and another opens it with the renderer failed |
| S5-02 | Let the render scale recover on a 60 Hz screen, so one slow moment no longer leaves the picture blurry ([#549](https://github.com/yaaf-some/career-os/issues/549)) | cloud | - | done | A unit test steps the governor down and back up at 16.7 ms frames without oscillating; look-dev frames in the PR |
| S5-03 | The worn look pass: stone, timber, metal, water and sky read old and weathered at all five concept places, with no smooth "play-dough" surfaces | cloud | S5-02 | done | Concept art beside before and after shots of Last Watch, Sunken Sun, Bell Marsh, Bellwatch and Millhaven, with draw calls and triangles |
| S5-04 | ⚑ Accept the worn look or send it back | owner | S5-03 | done | The owner's decision on the S5-03 shots |
| S5-05 | Replace the leftover plain shapes still seen in normal play (dock milestone crate, lantern, mast and pennant, bottle cork and note, buoy beacons) with kit pieces | cloud | S5-04 | done | A test finds no primitive geometry on those objects once models load; load-failure fallbacks, the hidden procedural towns included, may stay |
| S5-06 | Offer trawler designs with a working chimney to replace the placeholder ([#554](https://github.com/yaaf-some/career-os/issues/554)) | cloud | S5-04 | done | Two or three designs shot side by side in the game |
| S5-07 | ⚑ Pick the trawler | owner | S5-06 | done | The owner's pick from the S5-06 shots |
| S5-08 | Ship the picked trawler | cloud | S5-07 | done | The picked model is in the game with its source and provenance |
| S5-09 | ⚑ Tap "Test the passkey check" in the installed iPhone app ([#459](https://github.com/yaaf-some/career-os/issues/459), ADR-029 stage 1) | owner | - | todo | The owner sees "passed" |
| S5-10 | ⚑ Add the owner-change routes to the `career-os-step-up` Access app | owner | S5-09 | todo | The Access app covers the paths ADR-029 lists |
| S5-11 | The Worker refuses owner changes without the passkey re-check ([#459](https://github.com/yaaf-some/career-os/issues/459)) | cloud | S5-10 | todo | Tests cover pass, fail and expired; a failed check fails closed |
| S5-12 | Profile editor in the Boathouse, and edit any letter line ([#457](https://github.com/yaaf-some/career-os/issues/457)) | cloud | S5-11 | todo | An e2e test edits the profile behind the re-check and a letter line, and both are stored as new versions |

## S8 · Match the five places to the concept art (done)

Approved by the owner on December 22, 2026: "Everything looks good", in answer to
the pictures of Sunken Sun, Last Watch and the boat and to the question whether to
carry on with the lamp light and Millhaven. The sunset choice is quoted in S8-01.

Closed on December 23, 2026. All the work on the five places is merged: S8-02 ([#687](https://github.com/yaaf-some/career-os/pull/687)), S8-03
([#688](https://github.com/yaaf-some/career-os/pull/688)), S8-04
([#693](https://github.com/yaaf-some/career-os/pull/693)), S8-05
([#692](https://github.com/yaaf-some/career-os/pull/692)) and S8-06
([#689](https://github.com/yaaf-some/career-os/pull/689)). The full Mac set and the
owner's sign-off moved to the end of S10, because the places move to a new map first.

All five places are in the world. Before this stage, compared with the concept boards in
`docs/design/art-references` (S5-03 shots and the Mac set, December 22, 2026):

- **Sunken Sun:** Furthest off. The village sits on top of a grey rock with no quay at the water; the coral headland and cypresses are missing, the umbrella pines hardly show, and dusk is grey-brown instead of coral.
- **Last Watch:** Well short. One cottage and a lighthouse, where the board has a hillside of cottages, lit steps, and sheds on a pier.
- **Millhaven:** Partly there. The crane, boatyard shed and wheel exist, but the shore is short, has one arched shed instead of two, and the red wheel is lost against a bare grey rock.
- **Bellwatch:** Close. Missing the long lamp reflections.
- **Bell Marsh:** Close. No model work planned.

Every place also lacks the broken amber lamp light on the water that all four
boards show: today only the two town landings have it, close in.

How the rows run: build in a cloud thread with the studio kits, then take the
shots on the owner's Mac ([shots runbook](../runbooks/shots.md)) before the PR
is marked ready. Rows with `-` under Needs wait on no other row and touch separate
layouts, so two can run at once. None of them edits the trawler. The wear stays
at the accepted strength (0.65) and no texture may visibly repeat. All models
together stay under the 2,000 KB budget (1,009 KB today).

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S8-01 | ⚑ Choose how far the coral sunset goes. Owner, December 22, 2026: "Yes coral around sunken sun". The rest of the bay keeps its dreary dusk | owner | - | done | The owner's choice is quoted here |
| S8-02 | Sunken Sun meets the sea: a coral headland, a stone quay with arches at the waterline, umbrella pines and cypresses, as kit pieces (Sculta and Hullyeah through `scripts/assets/build.sh`) | cloud | - | done | `landmarkClearance.test.ts` also proves the quay stands at the waterline and joins the village stairs; hull contact works at the quay; the new triangle cap is written in `kits.md`; concept beside before and after shots, day and dusk |
| S8-03 | Last Watch becomes a hillside settlement: more cottages at different heights, lamps up the stair, and two sheds on a short pier, reusing the Bellwatch and Millhaven kits before modelling anything new | cloud | - | done | A layout test finds at least four cottages and two pier sheds, all clear of the rock and reachable from the stair; the Bellwatch landing stays navigable; the new triangle cap is written in `kits.md`; concept beside before and after shots, day and storm |
| S8-05 | Millhaven as the larger working shore: a longer pier, a second arched shed, a fish shed with its awning, and the red wheel standing clear of the rock behind it, from the existing kit | cloud | - | done | A layout test finds both arched sheds and a longer quay than today, within `TOWN_BUDGET`; the public berth stays navigable; the wheel reads red in the portrait shot; concept beside before and after shots |
| S8-04 | Lamp light on the water: broken amber paths under the lit windows of all five places from dusk to dawn, in the existing three.js TSL ocean shader | cloud | - | done | A unit test finds a light path for each place and none by day; no added draw calls; no repeating pattern in shots taken near and far; both WebGPU and WebGL2 checked |
| S8-06 | Coral sunset around Sunken Sun only (S8-01), in the existing sky, fog and light shaders | cloud | S8-01, S8-02 | done | Dusk shots of Sunken Sun beside its board, and of the other four places unchanged; the change fades in and out while sailing with no visible edge |
| S8-07 | Moved to S10-14: one full Mac set of the finished world: each place beside its board, by day and dusk, at iPhone portrait, 1440 and 1920 (`apps/web/scripts/shots.mjs`) | mac | S8-02, S8-03, S8-04, S8-05, S8-06 | dropped | One comparison sheet with draw calls and triangles, and no console errors |
| S8-08 | Moved to S10-15: accept the five places or send one back | owner | S8-07 | dropped | The owner's decision on the S8-07 sheet |

## S9 · A solid base and a home to sail back to (backlog)

Approved by the owner on December 23, 2026: "Let's keep it a web app but really boost
the fidelity and finalization for what it has", then "Sounds good. Let's start" to
building speed, menus, the Wheelhouse and one quest first. Later the same day: "Broken
coast is excellent" (the map), "The wheelhouse could and should undergo a major revamp.
The 2d look is still ideal", and "Don't worry about 2 minutes. Playing the game will be
fun." To the finished plan (Wheelhouse layout, first reward, go-ahead for this stage) the
owner answered: "1. Yes 2. Upgrades should be primarily visual, not functional. The
current speed is fine. The look and feel of the boat can be changed. 3. Yes"

What those words change:

- **Playing comes first.** In the finished game you sail home to open a catch. Since
  December 23, 2026 the rule is "Jobs two taps away": the owner asked for one Menu button
  holding the logbook, chart and inventory. After S9-34, a plain jobs list remains as
  the safety net when 3D can't load and for VoiceOver.
- **The notes and menus are open again.** Field Notes stays the source of mood, not the
  final design. The new design is the owner's pick in S9-11.
- **Current direction (26 December):** the merged #739 sea-level 3D foreman’s wharf is a provisional foundation. The previously approved tall painted Wheelhouse study is paused, not discarded. Audit and rebuild failing parts of the actual dock before any expansion. Historical S9-17 to S9-23 tall-house layout/painting rows remain recorded but are paused. S9-24/25 have a local optional durable catch candidate, pending review and merge. The safe access (#751) and weather (#752) contracts have merged. S9-30 is the shared-world berth, collision and camera-continuity candidate; merge and physical device verification, not a redesigned or approved hut, remain the gate.
- **Upgrades change how the boat looks and feels, not what it can do.** Its speed stays as
  it is. The first is a new coat of paint: the hull is the biggest thing the normal camera
  shows, by day and night, so the change is plain on every trip.
- Rows build behind a preview switch until S9-34, so the live app keeps working.
- Protected files change once, in S9-34.

The end goal, maps and Wheelhouse sketch are the owner's private page "WaterLine: the
finished game". Rows are about half an hour each. Every visible row also needs the
usual shots at 390 portrait, 1440 and 1920.

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S9-01 | Place names fade in, small and calm, as you arrive | cloud | - | todo | A test sails into each of the five places and the Wheelhouse and sees its name once per arrival, gone within 5 seconds, announced to VoiceOver; Reduce Motion shows it without movement |
| S9-02 | A measuring mode for the phone: switches for the sea's detail, sky and mist, far places, cliffs and edge smoothing, each timed for 20 seconds | cloud | - | done | One tap runs every switch in turn and shows frame p50 and p95 for each, with a Copy button; off by default and absent from normal play |
| S9-03 | The test sail: marker buoys in empty water at the Broken Coast distances, at the boat's current speed | cloud | - | done | A test drives the boat between each pair of buoys and gets the planned time within 10%; opened only by its own address |
| S9-04 | Time each switch on the Mac's Safari with the real GPU | mac | S9-02 | todo | A dated table in `docs/research` names the three costliest layers |
| S9-05 | ⚑ One iPhone sitting of about ten minutes: run the measuring mode, then the test sail | owner | S9-02, S9-03 | todo | The copied numbers and the owner's word on the distances are recorded here |
| S9-06 | Draw only the places near the boat; far ones become a simple outline in the mist | cloud | S9-04 | todo | Triangles in open water fall by at least a third from today's 267,000 to 325,000; no visible pop in a recorded sail |
| S9-07 | Make the costliest layer in S9-04 cheaper | cloud | S9-04 | todo | The same Mac run shows a lower p95 at the same render scale, with before and after shots that look the same |
| S9-08 | Stop drawing the bay while a page or the Wheelhouse covers it | cloud | - | todo | A test counts no frames while covered and a clean picture within one frame of closing |
| S9-09 | Full screen: a button on iPad and computers, and a one-time Home Screen tip on iPhone, where Safari allows no button | cloud | - | todo | Tests cover both paths and that the tip never returns once closed |
| S9-10 | Three designs for the notes, menus and loading screen as things from this world, each shown on the report, logbook, chart, catch note, buttons and loading | cloud | - | done | One comparison sheet at iPhone size; each design keeps 16 px text, 4.5:1 contrast, 44 pt targets and double-size text |
| S9-11 | ⚑ Pick the notes and menus design. Owner, December 23, 2026: "option B but I want to rework the buttons", then "Iron and brass" for the sea buttons | owner | S9-10 | done | The owner's pick is quoted here |
| S9-12 | Build the shared paper, headings and buttons from the pick | cloud | S9-11 | todo | A page shows every piece at normal and double text size; axe finds no errors |
| S9-13 | The job report in the new design, from the S4-01 fit, gap and letter angle | cloud | S9-12, S4-01 | todo | An e2e test reads a report, keeps it and lets it go, with no new model call |
| S9-14 | The logbook, letters and CVs in the new design | cloud | S9-12 | todo | The existing logbook e2e tests pass unchanged; keyboard and VoiceOver names are the same |
| S9-15 | The chart and the on-screen buttons in the new design | cloud | S9-12 | todo | Existing chart tests pass; every target is at least 44 pt |
| S9-16 | The loading screen in the new design, handing over to the sea without a flash | cloud | S9-12 | todo | It shows real progress, works with Reduce Motion, and a frame-by-frame capture has no blank frame |
| S9-17 | ⚑ Accept the Wheelhouse layout sketch or send it back. Owner, December 23, 2026: "Yes" | owner | - | done | The owner's answer is quoted here |
| S9-18 | Paint the main room, tall: two or three candidates with Codex image generation, approved plates as style references, surfaces left blank for text | mac | S9-17 | todo | A sheet of candidates at iPhone size with the station spots marked; prompts saved beside the earlier ones |
| S9-19 | ⚑ Pick the main room painting | owner | S9-18 | todo | The owner's pick is quoted here |
| S9-20 | Paint the boat shed to match, extend both rooms for wide screens, cut out the pieces that change (rembg), and make depth and surface maps (Marigold) | mac | S9-19 | todo | The two rooms join with no seam at 390, 1440 and 1920; web files under 1.5 MB in all; sources recorded |
| S9-21 | The Wheelhouse shell with grey boxes: rooms stacked in one tall view, drag to climb, tap to lean in, Back to lean out | cloud | S9-08, S9-17 | todo | An e2e test reaches every station by touch, by keyboard and from a plain list for VoiceOver; leaning in is instant with Reduce Motion |
| S9-22 | Put the paintings in, with depth as you drag, stove and lamp light on the wood, and restrained edge light | cloud | S9-20, S9-21 | todo | p95 under 17 ms on the Mac's Safari at iPhone size; all writing is real text, checked at double size |
| S9-23 | The window shows the game's own weather and hour; the lamp, stove door and papers answer a touch | cloud | S9-22 | todo | Shots of clear, rain, dusk and night; touch effects have tests and stay still with Reduce Motion |
| S9-24 | The catch box: a catch at sea shows role, place and current fit; optionally waits aboard, four at most | cloud | S9-12 | todo | Catches survive a reload and a second device (a key in `settings`, no migration); a fifth cannot be stowed; direct read/keep/let go and Jobs still work; no migration |
| S9-25 | The catch table: unfold each wet note, read its report, keep it or let it go | cloud | S9-13, S9-21, S9-24 | todo | An e2e test catches at sea, sails home, unpacks and keeps; the box is then empty |
| S9-26 | The board and the desk: every job found, and the jobs you kept with their letters and CVs | cloud | S9-14, S9-21 | todo | An e2e test finds an uncaught job on the board and a kept job's letter at the desk; closing dates come first |
| S9-27 | The wall: what's due and what's coming, from the dates the app already has | cloud | S9-12, S9-21 | todo | Tests cover due, overdue and nothing due; a note opens its job |
| S9-28 | Rumours on the wall, worked out by code from true things: a new match, a follow-up due, a company kept before, tonight's light | cloud | S9-27 | todo | Every rumour carries the record it came from; no data gives no rumour; three at most |
| S9-29 | Rebuild the sea-level foreman’s wharf foundation as approved shared kit pieces (the earlier tall hut on its rock is paused) | cloud | S9-17 | todo | Phone and desktop actual scene review; readable berth from the bay by day and dusk, anchored collision and clearance; within the triangle budget |
| S9-30 | Physical foreman’s wharf continuity: one authoritative berth in the sea world, swept hull/rope/wharf clearance, safe camera approach, cast-off and return | cloud | S9-15, S9-29 | todo | The real sea scene contains the approved berth/collision geometry; a voyage returns and leaves from the same clearance-tested mooring pose without a position jump. Menu and Chart remain accessible while graphics boot or fail. The access-only candidate does not complete this task. |
| S9-31 | The first quest and upgrade: approve a letter and send that application, find tins of paint on the bench, choose a colour, and the boat wears it | cloud | S9-21, S9-24, S9-32 | todo | A test proves the paint comes only from a recorded sent application with an approved letter, once; the colour survives a reload, can be changed back, and top speed is the same before and after |
| S9-32 | Three coats of paint for the trawler, old and salt-worn, with darker smoke to match each | cloud | - | todo | Mac shots of each beside today's boat from the normal camera, by day and dusk; no added draw calls; the owner's yes to the colours is quoted here |
| S9-33 | One Mac set of the Wheelhouse and the new pages, with frame times | mac | S9-16, S9-23, S9-25, S9-26, S9-28, S9-30, S9-31 | todo | One sheet at iPhone portrait, 1440 and 1920 with no console errors |
| S9-34 | **Jobs moves into the Wheelhouse.** Turn the switch on for everyone, remove the Jobs button, keep the plain list for a failed 3D start and VoiceOver. Changes `REVIEW.md`, the Stage 1 acceptance test and the rule in `AGENTS.md` in one PR; the first two need the owner's approval by CODEOWNERS | cloud | S9-33 | todo | The failed-3D test still reaches a job; a VoiceOver-order test finds the plain list; no other route opens Jobs at sea |
| S9-35 | ⚑ Play it on the iPhone and say whether it is fun | owner | S9-34 | todo | The owner's words, and a yes or no to S10, are quoted here |

## S12 · Architecture and living cove rebuild (active)

Owner approved the long-term direction in project chat on 27 December 2026.
The current priorities are the existing-world experience and the one live-aboard boat
(exterior sailing + first-person aboard): S12-07/10/11 partial work, S4 career truth,
current art/interaction and deterministic verification. These are localized slices,
not completion of any dependent roadmap row. S5/S9 remain parked, not erased; older
home-hub concepts are superseded by the live-aboard direction. S10 and expanded-world
portions of S12-03/08/09 are paused until existing priorities are complete, not dropped.
Keep Three.js as the shipping baseline; linked Blender, portable tools and other
native/browser engines remain exploratory. See the [current priorities](../design/waterline-roadmap.md)
and [architecture rebuild contract](../design/waterline-architecture-rebuild.md).
No production switch based on a lab or blockout.

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S12-01 | Extract authoritative pending approach/action lifecycle ([#769](https://github.com/yaaf-some/career-os/issues/769)) | cloud | - | todo | Existing action/arrival behavior preserved; deliberate stale, cancel and duplicate regressions rejected; native station interaction remains correct |
| S12-02 | Linked Blender Projects source/export pilot ([#770](https://github.com/yaaf-some/career-os/issues/770)) | mac | - | todo | One validated hero/library asset, separately owned linked files, pinned color/rig/anchor/clip metadata, dependency-only edit/export, broken-link failure, existing asset budgets |
| S12-03 | Define expanded coast, actual distinct towns and navigable routes ([#771](https://github.com/yaaf-some/career-os/issues/771)) | cloud | - | todo | One versioned neutral layout maps real landing anchors, route geometry, boundaries, travel timing and purposeful discovery; both distinct towns physically fit, no placeholder clone or scaled-down compromise |
| S12-04 | Reusable calibration and actual geometry preflight ([#772](https://github.com/yaaf-some/career-os/issues/772)) | cloud | - | todo | Verified-byte model decode, scale/anchor/role/clip tests, transformed route clearance, intentional intersecting model and wrong valid GLB rejected; limits explicit |
| S12-05 | Optional standalone workerd recovery oracle ([#773](https://github.com/yaaf-some/career-os/issues/773)) | cloud | - | todo | Pinned actual runtime and migrations, synthetic real app routes, strict parity with Miniflare, stale-write mutant and force-kill restart; mandatory tests unchanged |
| S12-06 | Create reusable scene registry, data-defined location and explicit pool lifecycle ([#769](https://github.com/yaaf-some/career-os/issues/769)) | cloud | S12-01, S12-02, S12-04 | todo | Add a new location using authored data rather than renderer branches; verified assets, attach/disable/reattach/teardown, native hit and occlusion tests, stable domain IDs |
| S12-07 | Separate deterministic fishing, haul and interaction session authority ([#748](https://github.com/yaaf-some/career-os/issues/748)) | cloud | S12-01 | todo | Native misses, retries, cancellation, stow, reload and prior occurrence protection prove exact actual domain and D1 state; no fake career records |
| S12-08 | Implement expanded coast, world bounds, water coverage and shore contact | cloud | S12-03, S12-04 | todo | Actual corridor and swept/conservative hull clearance, route times, distant water, camera and shore contact through weather/light; negative controls; old default safe until integration |
| S12-09 | Audit and rebuild concept-led Bellwatch, Millhaven, live Wheelhouse, other locations, nature and rare phenomena as authored libraries ([#749](https://github.com/yaaf-some/career-os/issues/749)) | mac | S12-02, S12-08 | todo | Real distinct landmark designs, navigable supports and bridges, usefully scaled waterfront/home, every existing location/nature/rare encounter audited and retained or deliberately redesigned; no geometry clashes; inspected matched concept/current screenshots and asset budgets |
| S12-10 | Rework in-world fishing, haul, notes and home actions ([#750](https://github.com/yaaf-some/career-os/issues/750)) | cloud | S12-06, S12-07, S12-09 | todo | Real player loop and animation, intuitive accessible actions, actual career evidence, no flat mock-up approval; native touch, keyboard and fallback checked |
| S12-11 | World streaming, frame pacing and recovery | cloud | S12-08, S12-09, S12-10 | todo | Repeat voyages, asset memory after multiple laps, stable frame delivery and actual device loss/restart recovery; browser and Mac measurement at matched quality |
| S12-12 | ⚑ Review golden voyage, concept fidelity and complete playable stage | owner | S12-10, S12-11 | todo | All locations, natural features and rare encounters accounted for against approved concept and existing mechanics; independent inspected 390 portrait, 1440 and 1920 evidence and owner art/experience acceptance; rejected work returns for correction |
| S12-13 | ⚑ Milestone physical iPhone acceptance | owner | S12-12 | todo | Actual iPhone 17 controlled benchmark compared with prior baseline and sustained sailing/interaction; no recurring phone burden |

## S10 · The Broken Coast (backlog)

The owner chose this map on December 23, 2026. Same places, more water between them,
with distinct environments and discoveries later. Expansion is now paused pending the
existing-world experience; the rows and dependencies below remain future planning.
The costly cliff trial ([#699](https://github.com/yaaf-some/career-os/pull/699)) is not part of it.

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S10-01 | The coastline as one data file: shore, islands, places, routes | cloud | S9-05 | todo | A test walks every route on water and matches the accepted times within 10% |
| S10-02 | Collision and the edge of the world follow the coastline instead of a circle | cloud | S10-01 | todo | A test pushes the boat at the whole shore and never lands or leaves the map |
| S10-03 | The sea sheet follows the boat, and shore depth and surf follow the coastline | cloud | S10-01 | todo | No visible edge at the far corners; surf touches every shore; no added draw calls |
| S10-04 | The camera and the mist fit narrow channels and open water | cloud | S10-02 | todo | A recorded sail through the narrowest gap keeps the boat in view and never cuts into rock |
| S10-05 | One finished stretch of the new shore, sea to clifftop | cloud | S10-02, S10-03 | todo | Shots from the water by day and dusk, at a cost no higher than today's cliffs |
| S10-06 | ⚑ Accept the stretch or send it back | owner | S10-05 | todo | The owner's decision is quoted here |
| S10-07 | The rest of the mainland shore from the same kit | cloud | S10-06 | todo | No visible repeat along a full coastal sail |
| S10-08 | The islands and sea rocks | cloud | S10-06 | todo | Each channel stays navigable in a test and reads differently in shots |
| S10-09 | Move the five places and the Wheelhouse to their new spots | cloud | S10-02 | todo | Clearance, docking and name tests pass at every place |
| S10-10 | Load a place as you come near and let it go when you leave | cloud | S9-06, S10-09 | todo | Memory after three laps matches memory after one; no hitch over 50 ms |
| S10-11 | Spread the fishing spots so each trip passes one | cloud | S10-09 | todo | A test finds a spot in reach of every route and none in a channel too narrow to stop |
| S10-12 | The chart drawn as the new coast, and the boat follows real routes round the land | cloud | S9-15, S10-01 | todo | A test sails every pair of places by chart without touching land |
| S10-13 | Something new at least every 20 seconds on each route: a headland, a light through mist, a change of weather | cloud | S10-07, S10-08 | todo | A list per route with times, checked against a recorded sail |
| S10-14 | One full Mac set: each place beside its concept board, by day and dusk, plus each route (was S8-07) | mac | S10-04, S10-10, S10-11, S10-12, S10-13 | todo | One sheet with draw calls, triangles and frame times, and no console errors |
| S10-15 | ⚑ Accept the new coast and its five places, or send one back (was S8-08) | owner | S10-14 | todo | The owner's decision on the S10-14 sheet |

## S11 · More reasons to go out (backlog)

Only if the owner enjoys S9 and S10. The owner asked for notifications, scenes in the other
places and more upgrades on December 23, 2026.

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S11-01 | Notifications, server half: one message for what the wall already says is due, sent from its own schedule. Prepares every protected file in one PR | cloud | S9-27 | todo | Tests cover sending, a dead subscription and nothing due; one message stays under the free plan's 10 ms on Workers |
| S11-02 | ⚑ Say yes to notifications, add the key pair as a secret, approve the protected files | owner | S11-01 | todo | The secret is set and the PR is merged |
| S11-03 | Ask for permission from the wall, never at start; choose quiet hours; turn it off in one tap | cloud | S11-02 | todo | A test message arrives on the installed iPhone app, with nothing private in its text |
| S11-04 | A deeper look at one report on request, three a day | cloud | S9-25 | todo | Every claim quotes the posting or an approved fact; the daily cap test proves job reading still fits |
| S11-05 | Paint the loft: the chair by the stove pipe and the shelf | mac | S9-35 | todo | It joins the main room with no seam; the owner has picked it |
| S11-06 | The chair and the shelf work: today's look back, tomorrow's first thing, and finds you can pick up | cloud | S11-05 | todo | Tests cover a busy day, an empty day and an empty shelf |
| S11-07 | A brass lamp with a warmer glow, earned by a follow-up on time | cloud | S9-31 | todo | Needs a recorded follow-up first; it reads at play size by dusk, lights no further than today, and adds no light cost |
| S11-08 | One place to step into, painted like the Wheelhouse: Last Watch first | mac | S9-35 | todo | Two candidates for the owner |
| S11-09 | ⚑ Pick the scene, and decide whether the other places get one | owner | S11-08 | todo | The owner's decision is quoted here |

## S6 · Accept the voyage on the iPhone (backlog)

The last step, after S5, S9 and S10. If the Mac is ever unavailable, S6-01 is
dropped and the game's stats line on the iPhone supplies the numbers.

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S6-01 | Measure one named build on the Mac's Safari with the real GPU: time to steering, frame p50 and p95 over ten minutes | mac | S5-02, S5-04, S10-15 | todo | A dated measurement note in `docs/research` with the build SHA |
| S6-02 | ⚑ Play the voyage on the iPhone and accept or send it back | owner | S5-01, S5-02, S5-05, S5-08, S10-15 | todo | The owner's recorded run and decision on #547 |

## S7 · The studio status board, on hold (backlog)

On hold by the owner since December 22, 2026. This is only the web page in
`apps/wheelhouse` that shows the studio's state. The Wheelhouse inside the
game is S9.

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S7-01 | Feed the Wheelhouse board from the board JSON in the Studio status issue instead of the Duet artifact store (was S0-11) | cloud | - | todo | An e2e test with a fixture issue body shows the same jobs on the hut's chalk board, and the deployed hut shows the live issue |
