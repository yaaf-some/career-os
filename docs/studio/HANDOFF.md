# Handoff

The one page that lets a new session on any agent (Codex, Antigravity, Claude Code) carry on from
where the work stands, with the same goals and the same quality bar. Read [AGENTS.md](../../AGENTS.md)
first, then this. Update this page before reporting any task done or blocked: rewrite it in place,
keep it short, and keep secrets and personal data out of it (the repository is public).

This page is notes, not approval. Check the branches and PRs before you rely on it.

## The end goal

The owner's private page "WaterLine: the finished game" is the end goal; [ROADMAP.md](ROADMAP.md) S9
and S10 carry it into rows. If you can't open the page, this is the short of it:

- WaterLine is finished when job searching feels like keeping a small boat on a dreary old coast. A
  new idea has to make sailing, fishing or coming home better, or help the next real job step.
- The Wheelhouse is home, on its own rock: a tall painted 2D picture (boat shed, main room, loft).
  Drag to climb, tap to lean in, Back to lean out. The board holds every job, the wall notes and due
  dates, the catch table opens and keeps or lets go a catch, the desk holds letters and CVs.
- At sea a catch shows only role, place and how strong it is. The full report (where you fit, what is
  missing, the letter angle, quoting only the posting and your own facts) is read at home. The catch
  box holds four.
- The map is the Broken Coast (B): about 5 times taller and 3 times wider, after a test sail.
- Upgrades are mainly looks, earned by real job steps, paint first. Speed does not change.
- If the sea can't load, a plain list still opens every job. Until the new Wheelhouse is ready, jobs
  stay reachable at sea (the Jobs button today; Menu, then Inventory, once #725 ships).

### Later, not to build yet

A demo mode (owner, 2026-12-23): the whole game with none of the Cloudflare background work, on a
well filled, made-up set of things to fish in place of jobs: salvage from drowned towns, strange sea
creatures and messages in bottles. Each of the three has its own rarity levels, unique objects,
"scores" and things to see in the Wheelhouse. Same events, rumours, places and quests, and a save
that lasts. Not settled: how players get in, since the app now asks for a Cloudflare sign-in before
anything.

## Goal and taste

The WaterLine game inside career-os: a job search you play, by boat. How the owner wants the studio
run is in [project-coordinator.md](project-coordinator.md).

- iPhone Safari in portrait first. Also check 1440 and 1920 desktop. No phone landscape.
- The app fills the whole iPhone screen, above all installed from the Home Screen (the owner's
  December 23 report).
- three.js stays. Web app first.
- Dredge is the main inspiration: intense, dreary, old, worn. Not a real ocean, not smooth or
  "play-dough". CC0 textures.
- Concept art is final, and all five places are in the world. Only the trawler's 3D design is
  decided. Kits and code-first assets, no UV imports.
- Notes and menus were reopened on December 23; Field Notes is still the source of mood.
- Live iPhone testing is the very last step.
- Art taste and direction stay draft until the owner says yes. The job is done when the check in
  the roadmap row passes and what a player sees has been looked at, not only measured.
- Show the owner pictures when new visual work is ready.
- One task at a time and cheap models where they do the job: usage is the budget.

## What the owner has picked

All on 2026-12-23:

- Map B, the Broken Coast; the Wheelhouse layout sketch; playing comes first.
- Notes and menus: design B, "The Skipper's Scraps" (`docs/design/notes-menus/`, `b.html`). Torn
  pinned notes for the job report, tags for the logbook, a pinned chart, a loading scrap. "This is
  the look we went with."
- Sailing buttons: "Iron and brass" (`iron.css`), not the tags in the B sheet. Then: they were all
  too big for an iPhone, Cast here most. They are now 46px and Cast 52px, in the mock-up and in
  the game (#720).
- The job page had lost the in-world feel. Build it from design B; the Wheelhouse hub and the Broken
  Coast map are still part of the plan and not started.
- Sea screen, later that day: replace "Cast here" with one small themed action button, and put the
  logbook, chart and an "inventory" behind a second themed button. The inventory is jobs for now,
  "more like an inventory of items or notes" than a second logbook, and must later hold the demo
  mode's catches.
- Menus, buttons and labels must look like part of the game world, not placed on top of it.

## Where it stands (2026-12-23)

| Work | Where | State |
|---|---|---|
| Smoother edges on phones | #704 | Merged. Frame time on a real iPhone not measured; `?measure` times it |
| Camera stays out of rock | #707, `claude/waterline-camera` | Draft. Checks pass. Measured by simulation, not looked at in a browser. Needs filming on the Mac and the owner's look |
| Black frame on canvas resize | #708, `claude/frame-blink` | Draft until filmed in Safari on the Mac |
| Job report as design B, with fit, gap and letter angle (S4-01, S9-13) | #700 | Merged and live (release run passed its health and Access checks). Not yet looked at on the owner's iPhone |
| Notes and menu designs (S9-10, S9-11) | #709 | Merged. In the game: the job report (#700), the logbook with its letter page (#722), the sailing buttons (#720) and the chart (#724). Catch card and loading still have the old look |
| Logbook and letter page as design B (S9-14) | #722 | Merged. Checked in Mac WebKit and CI; empty logbook and a filled letter form not pictured (demo mode has no templates). Not yet looked at on the owner's iPhone |
| Iron and brass buttons at sea (S9-15, buttons only) | #720 | Merged. Jobs top left, Chart top right, Logbook with its count bottom left, Cast here bottom right only beside a float. Pictured at 390, 1440 and 1920 with demo data, printed by CI. Not yet looked at on the owner's iPhone |
| Sea menu repaint (S9-15) | #725 (base), #729 (`feat/seamenu-inventory-paint`, draft) | Owner approved repainting the sea menu to match the painted sea chart (#726, #728). Menu (`SeaMenu.tsx`) opens an aged watercolour notebook page with hand-painted logbook, rolled chart + compass, and chest + bottle illustrations, ink handwriting (`ScrapPencil`), dashed sepia rules, and a transparent-alpha brass pin over the unchanged iron Menu/Close buttons. Draft — do not merge or deploy. |
| Sea chest inventory (S9-15) | #729 (base), `feat/sea-chest-inventory` (draft, stacked on #729) | Owner approved replacing the pinned-notes inventory with the open ship's sea chest ("Build the chest"). One chest painting (`sea-chest.webp`) backs both empty and filled states, with separate transparent WebP sprites extracted via macOS Vision (`chest-bottle-green.webp`, `chest-bottle-amber.webp` visually equalized for Strong; `chest-scroll-a.webp`, `chest-scroll-b.webp` for Good; `chest-scroll-c.webp` weathered scroll for Worth a look — no small folded note). Five finds per view strongest first with `Back up` / `Dig deeper` paging (zero digits in Inventory DOM). Real HTML job titles on varied torn, darkened `sightings-paper.webp` strips with drop shadows (up to 2 lines before ellipsis), zero overlaps, `>= 44px` tap targets, Reduce Motion safe, full-height mobile framing (`100dvh`, `object-position: center 62%`). Note: `gemini-nano-banana-3` quota hit HTTP 429 at `2026-12-23T19:45:04Z` (reset `2026-12-23T23:56:16Z` / `2026-12-24 01:56` local), so sprites were extracted from the existing same-model mock-up paintings rather than shipping mismatched art. Checked in WebKit `390×844` / `320×568` and Chromium `1440×900` (0 console/page errors, 0 overflow, 0 axe violations); physical iPhone Safari and installed PWA not yet tested. Draft — do not merge or deploy. |
| Chart as design B (S9-15) | #724 | A pinned paper map of today's cove: a pin for Bellwatch, Millhaven, Boat and Open water, the current one red; scraps and small tags below. Pictured at 390, 1440 and 1920 with demo data, printed by CI. Not yet looked at on the owner's iPhone. The Broken Coast map (S10-12) is still to come |
| Wheelhouse room (S9-18, S9-19, S9-21 preview) | #721, paintings in #718 | Owner picked A, Lantern shift, and asked for it live. It is the standalone `apps/wheelhouse` page (a private Claude artifact, republished by hand, not by the release; updated with this room on 2026-12-23, and its job board still shows the 20 December report). Catch handling and the in-game hub remain to build. #718 (source paintings) is still a draft |
| Full screen in the installed iPhone app | #723 | Merged and live. **Confirmed full screen on the owner's iPhone** (2026-12-23). A page-level height rule for WebKit bug 301108 replaced #705's taller layers, which iOS 26 clips; keep it that way |
| Phone speed test (S9-02) | `?measure` on the app | In place. Not yet run on a real iPhone or looked at by eye: S9-04 (Mac) and S9-05 (owner) |
| Action button, sea menu and inventory (S9-15) | #725 → #729 (`feat/seamenu-inventory-paint`) → #730 (`feat/sea-chest-inventory`) | Draft. Repainted menu in #729 (inherited by #730) splits into three separate small worn parchment tabs (`Logbook`, `Chart`, `Inventory`) above `Close` with zero dimmer, zero single note card, and zero subtitles/filler captions (`6.7%` of phone screen, `1.7%` of 1440 desktop). Filler lines removed from #729 pinned-notes Inventory and #730 sea chest. Checked in WebKit 390×844 DPR 2 and Chromium 1440×900 (`~/Code/career-os-native-tools/shots/chart-menu-fix/2-menu-closed.png`, `3-menu-open.png`). Jobs becomes two taps (#725 needs CODEOWNERS approval) |

## Queue, one at a time

1. **#725, the sea menu and inventory.** Mark it ready only after the owner says yes to the
   pictures.
2. **The rest of design B in the game.** S9-12 (shared paper and headings), S9-16 (loading) and
   the catch card. Reuse `apps/web/src/app/world/scraps.css`,
   `logbook.css` and `world/art/`.

S9-02 is done.

## GitHub cleanup (done 2026-12-23)

Closed #552 and #554 (shipped) and #559 (superseded by sharding in #682). Left open although they
may be out of date: #560 (one brief template for all agents; this page and `AGENTS.md` cover
resuming, the trial it asks for was not run) and #547 (Stage 1 gate; its iPhone check moved to S6).

No branch was deleted. The owner said yes to deleting the merged ones, but GitHub refuses branch
deletion from cloud sessions (403), so it is theirs to do on the repository's Branches page. Safe:
`claude/ci-ready-for-review` (40064a3), `cloud/studio-pilot` (46a6bde) and
`dot/waterline-bellwatch-docs` (1291ec9). Keep `claude/sunken-coral-sunset-shots`: two
work-in-progress commits on it (c88f230, trial sun values; 86f7b78, trial quay reflections) never
reached `main`. Keep the unmerged `feat/waterline-landmarks`, `codex/waterline-light` and
`waterline/engine-ceiling` too.

## Checks

`bash scripts/check.sh` before every PR (`--full` adds build and e2e). PRs open only through the
Agent PR workflow ([cloud-sessions.md](../runbooks/cloud-sessions.md)). Screenshots and the other
evidence a change needs are in `AGENTS.md` rule 3; where no browser or real GPU is available, say
so in the PR. A cloud session without a browser can still get pictures: push a temporary spec in
`apps/web/e2e` that prints JPEGs as base64 into the CI log, decode them, then remove the spec. Call
those pictures CI WebKit stand-ins, not iPhone checks.

## Waiting on the owner

- A look at the camera (#707) once it is filmed on the Mac.
- Deleting the three merged branches named under GitHub cleanup.
- Older calls are the ⚑ rows in [ROADMAP.md](ROADMAP.md) and the list in
  [project-coordinator.md](project-coordinator.md).
