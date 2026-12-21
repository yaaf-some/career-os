# Studio roadmap

The owner approves a stage by merging the PR that marks it `active`. From
then on, agents work its tasks without asking again, following
[OPERATING-MODEL.md](OPERATING-MODEL.md). Only one stage of game work is
active at a time; Stage 0 (the studio itself) can run beside it.

Why a file and not only GitHub issues: every agent (cloud, Mac, Codex,
Antigravity) can read it offline from the checkout, it changes through
reviewed PRs like code, and `scripts/roadmap.mjs` can check it in CI. Each
task links its GitHub issue where one exists; the issue keeps the
discussion, this file keeps the order and the "Done when".

How to read a row:

- **Pool:** who should do it. `cloud` = needs no Mac hardware (a Duet
  cloud thread until Jan 8 2027, then `scripts/loop.sh --pool mac,cloud`
  on the Mac), `mac` = Claude Code on the owner's Mac (GPU, Safari,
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
| S0-01 | ⚑ Approve this operating model and land its PR | owner | - | todo | The operating-model PR is merged |
| S0-02 | ⚑ Switch on Codex automatic code review for career-os in ChatGPT's code review settings | owner | - | todo | A new PR shows a review from Codex |
| S0-03 | Land the studio playbook (local commit 6803c31 on the Mac) with the Duet credit line corrected and the six Dec 20 frontier-scan findings logged | mac | S0-01 | todo | `docs/studio/waterline-studio-playbook.md` is on main with both fixes |
| S0-04 | Reopen the toolchain survey from draft #582 through the Agent PR workflow, rebased on main | cloud | S0-01 | todo | The survey is merged and #582 is closed |
| S0-05 | Record the Godot verdict (slim web build 3.7 MB, over the 3 MB bar: stay on Three.js) in `docs/research` and close draft #584 | cloud | - | todo | The verdict doc is merged and #584 is closed |
| S0-06 | ⚑ Decide Babylon.js against Three.js from the `?bench=1` pages: Mac Safari numbers from the agents, iPhone run by the owner | owner | - | todo | An ADR with both runs and the decision is merged |
| S0-07 | Finish the native iPhone engine test (Bevy, then Godot, then Unity) and write up size, frame times and build steps | mac | - | todo | A results doc in `docs/research` is merged |
| S0-08 | Make the timing-sensitive e2e tests deterministic (controlled clock instead of wall time) so flakes don't stop the loop | cloud | S0-01 | todo | The e2e job passes on five reruns of the same commit |
| S0-09 | Read the last 50 merged PRs for bugs that came back and add any missing ones to REVIEW.md | cloud | S0-01 | todo | REVIEW.md lists them with the PR numbers |
| S0-10 | ⚑ After one week of the loop, review it: merges, reverts, review catches, pool usage; decide whether to widen what merges without the owner | owner | S0-01 | todo | A dated note in this file with the decision |
| S0-11 | Feed the Wheelhouse board from the board JSON in the Studio status issue instead of the Duet artifact store | cloud | S0-01 | todo | An e2e test with a fixture issue body shows the same jobs on the hut's chalk board, and the deployed hut shows the live issue |
| S0-12 | ⚑ Cut over from Duet by January 8, 2027: run `scripts/loop.sh --coordinate-only` once on the Mac, then `scripts/loop.sh --pool mac,cloud`, subscribe to the Studio status issue in the GitHub app, and answer one decision there | owner | S0-01, S0-11 | todo | A decision answered on the issue lands as a roadmap PR and one task from the Mac loop is merged, before Jan 8 |

## S1 · Prove one Bellwatch voyage (active)

The gate is [#547](https://github.com/yaaf-some/career-os/issues/547) and
the acceptance list in
[waterline-roadmap.md](../design/waterline-roadmap.md#stage-1-acceptance).
Stage-wide limits: reuse existing geometry, one short route, Three.js with
the WebGL2 fallback, no new gameplay systems, nothing touches production.

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S1-01 | Keep every eligible job one tap away, even when graphics fail or during a cast ([#553](https://github.com/yaaf-some/career-os/issues/553)) | cloud | - | todo | Acceptance tests pass for Jobs by keyboard without a cast, Jobs during a cast and Jobs with the renderer failed |
| S1-02 | Give the trawler momentum through a turn and a believable stop ([#552](https://github.com/yaaf-some/career-os/issues/552)) | cloud | - | todo | An e2e test steers a sharp turn and a stop with a controlled clock and checks heading and speed curves; verify shots at 390, 1440 and 1920 |
| S1-03 | A forgiving fishing loop: read the water, miss, retry, catch ([#555](https://github.com/yaaf-some/career-os/issues/555)) | cloud | S1-01 | todo | An e2e test completes an intentional miss, a retry and a catch, then finds the same job in the Logbook; no "dialog opened" proxy |
| S1-04 | Compose a readable dusk departure and measure the renderer ([#549](https://github.com/yaaf-some/career-os/issues/549)) | cloud | - | todo | `lookdev:snap` frames for the departure in the PR, no black flashes, renderer and render scale shown in the stats line |
| S1-05 | Measure one named build on the Mac's Safari with the real GPU: time to steering, time to Jobs, frame p50 and p95 over ten minutes | mac | S1-01, S1-02, S1-03, S1-04 | todo | A dated measurement note in `docs/research` with the build SHA |
| S1-06 | ⚑ Play the voyage on the iPhone and accept or send back Stage 1 | owner | S1-05 | todo | The owner's recorded run and decision on #547 |

## S2 · Build the approved landmarks (blocked by S1)

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S2-01 | Bellwatch entirely on tidal pilings ([#576](https://github.com/yaaf-some/career-os/issues/576)) | cloud | S1-06 | todo | Matched concept and game shots offshore and dockside at play size, phone cost recorded |
| S2-02 | ⚑ Swap the game trawler for the approved steam trawler with a working chimney ([#554](https://github.com/yaaf-some/career-os/issues/554)); the Blender version read as too CG, so the owner picks the model from side-by-side shots | mac | S2-01 | todo | The owner picks a model; it ships as one optimized GLB with its source and provenance |
| S2-03 | Millhaven's broad working coast and public berth ([#575](https://github.com/yaaf-some/career-os/issues/575)) | cloud | S2-02 | todo | Real approach and return, collision and hull contact, phone cost recorded |
| S2-04 | Sea props kit on by default (can buoy, flotsam, markers), replacing the lathe buoy and bottle ([#593](https://github.com/yaaf-some/career-os/pull/593)) | mac | S2-03 | todo | The `?props=sea` flag is gone and the kit shows in every preset |
| S2-05 | The catch: a fish kit (silver school, gilded fish, a few species) in place of the stretched octahedron | mac | S2-04 | todo | Fish read as fish at play size and the school stays one draw call |
| S2-06 | The leviathan: a segmented body with a head and fins in place of the octahedron chain | mac | S2-05 | todo | The body keeps its glow and dusk opacity and reads as one creature |
| S2-07 | Other boats: a rowing skiff, a ferry and a moored fleet for the towns | mac | S2-02 | todo | Three hulls in the towns, one atlas each, under budget |
| S2-08 | Docks and piers: plank, post and ladder kit replacing the extruded dock | mac | S2-01 | todo | Bellwatch and Millhaven berths use the kit |
| S2-09 | Millhaven buildings and dressing: houses, sheds, crates, nets and barrels beyond the current kit | mac | S2-03 | todo | No box or cylinder primitives left in `waterfront.ts` |
| S2-10 | Island dressing: pines, rock clusters and the lighthouse in place of the generated pine and faceted rock geometry | mac | S2-04 | todo | Pines and rocks come from the kit and the cove cliffs keep their silhouette |

## S3 · Expand the voyage (backlog)

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S3-01 | Distance from the two towns carries the voyage from shallows to abyss ([#558](https://github.com/yaaf-some/career-os/issues/558)) | cloud | S2-03 | todo | Outward and return times and navigation cues compared in a recorded run |
| S3-02 | ⚑ The mood of WaterLine and the two towns: dawn, dusk, rough weather ([#572](https://github.com/yaaf-some/career-os/issues/572)) | cloud | S2-03 | todo | Complete voyages in each condition, owner picks the look |
| S3-03 | Rare delights: sightings and phenomena ([#453](https://github.com/yaaf-some/career-os/issues/453)) | cloud | S3-01 | todo | Original concept art approved before each production asset |
| S3-04 | Sound ([#454](https://github.com/yaaf-some/career-os/issues/454)) | cloud | S3-01 | todo | Silence and Reduce Motion paths verified |
| S3-05 | iPad layout ([#455](https://github.com/yaaf-some/career-os/issues/455)) | cloud | S3-01 | todo | Verify shots at iPad sizes in the PR |

## S4 · Integrate the career work (backlog)

| ID | Task | Pool | Needs | Status | Done when |
|----|------|------|-------|--------|-----------|
| S4-01 | Job search, Logbook and usable documents ([#573](https://github.com/yaaf-some/career-os/issues/573)) | cloud | S1-06 | todo | One supported fit point, one explicit gap, one grounded writing angle; both entrances reach the same document |
| S4-02 | Measure Jobs list reads on local D1 ([#574](https://github.com/yaaf-some/career-os/issues/574)) | cloud | - | todo | A measurement note with the query plan and timings |
