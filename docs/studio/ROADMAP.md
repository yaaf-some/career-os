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

## S4 · Integrate the career work (backlog)

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S4-01 | Job search, Logbook and usable documents ([#573](https://github.com/yaaf-some/career-os/issues/573)) | cloud | - | todo | One supported fit point, one explicit gap, one grounded writing angle; both entrances reach the same document |
| S4-02 | Measure Jobs list reads on local D1 ([#574](https://github.com/yaaf-some/career-os/issues/574)) | cloud | - | done | A measurement note with the query plan and timings |

## S5 · Make the world worn and finish the voyage (active)

The look follows Dredge: intense, dreary, old and worn, never smooth. Field
Notes and the concept art are final, and every 3D model is still a
placeholder. New pieces are small reusable kits. Checks use iPhone portrait
in WebKit, 1440 and 1920; live iPhone testing of the voyage waits for S6.
S5-09 to S5-12 (the career track) may run beside the look work. S5-09 is a
one-tap passkey check on the phone, not a test of the game.

The world half (S5-01 to S5-08) finished on December 22, 2026; only the career
track is left here. World work continues in S8.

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

## S8 · Match the five places to the concept art (active)

Approved by the owner on December 22, 2026: "Everything looks good", in answer to
the pictures of Sunken Sun, Last Watch and the boat and to the question whether to
carry on with the lamp light and Millhaven. The sunset choice is quoted in S8-01.

Where the rows stood that evening:

- Approved and on their way to merge: S8-02 ([#687](https://github.com/yaaf-some/career-os/pull/687)),
  S8-03 ([#688](https://github.com/yaaf-some/career-os/pull/688)) and
  S8-06 ([#689](https://github.com/yaaf-some/career-os/pull/689)).
- Starting now: S8-05, Millhaven. Next: S8-04, the lamp light.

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
| S8-02 | Sunken Sun meets the sea: a coral headland, a stone quay with arches at the waterline, umbrella pines and cypresses, as kit pieces (Sculta and Hullyeah through `scripts/assets/build.sh`) | cloud | - | todo | `landmarkClearance.test.ts` also proves the quay stands at the waterline and joins the village stairs; hull contact works at the quay; the new triangle cap is written in `kits.md`; concept beside before and after shots, day and dusk |
| S8-03 | Last Watch becomes a hillside settlement: more cottages at different heights, lamps up the stair, and two sheds on a short pier, reusing the Bellwatch and Millhaven kits before modelling anything new | cloud | - | todo | A layout test finds at least four cottages and two pier sheds, all clear of the rock and reachable from the stair; the Bellwatch landing stays navigable; the new triangle cap is written in `kits.md`; concept beside before and after shots, day and storm |
| S8-05 | Millhaven as the larger working shore: a longer pier, a second arched shed, a fish shed with its awning, and the red wheel standing clear of the rock behind it, from the existing kit | cloud | - | todo | A layout test finds both arched sheds and a longer quay than today, within `TOWN_BUDGET`; the public berth stays navigable; the wheel reads red in the portrait shot; concept beside before and after shots |
| S8-04 | Lamp light on the water: broken amber paths under the lit windows of all five places from dusk to dawn, in the existing three.js TSL ocean shader | cloud | - | todo | A unit test finds a light path for each place and none by day; no added draw calls; no repeating pattern in shots taken near and far; both WebGPU and WebGL2 checked |
| S8-06 | Coral sunset around Sunken Sun only (S8-01), in the existing sky, fog and light shaders | cloud | S8-01, S8-02 | todo | Dusk shots of Sunken Sun beside its board, and of the other four places unchanged; the change fades in and out while sailing with no visible edge |
| S8-07 | One full Mac set of the finished world: each place beside its board, by day and dusk, at iPhone portrait, 1440 and 1920 (`apps/web/scripts/shots.mjs`) | mac | S8-02, S8-03, S8-04, S8-05, S8-06 | todo | One comparison sheet with draw calls and triangles, and no console errors |
| S8-08 | ⚑ Accept the five places or send one back | owner | S8-07 | todo | The owner's decision on the S8-07 sheet |

## S6 · Accept the voyage on the iPhone (backlog)

The last step, after S5 and S8. If the Mac is ever unavailable, S6-01 is
dropped and the game's stats line on the iPhone supplies the numbers.

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S6-01 | Measure one named build on the Mac's Safari with the real GPU: time to steering, time to Jobs, frame p50 and p95 over ten minutes | mac | S5-02, S5-04, S8-08 | todo | A dated measurement note in `docs/research` with the build SHA |
| S6-02 | ⚑ Play the voyage on the iPhone and accept or send it back | owner | S5-01, S5-02, S5-05, S5-08, S8-08 | todo | The owner's recorded run and decision on #547 |

## S7 · Wheelhouse, on hold (backlog)

On hold by the owner since December 22, 2026.

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S7-01 | Feed the Wheelhouse board from the board JSON in the Studio status issue instead of the Duet artifact store (was S0-11) | cloud | - | todo | An e2e test with a fixture issue body shows the same jobs on the hut's chalk board, and the deployed hut shows the live issue |
