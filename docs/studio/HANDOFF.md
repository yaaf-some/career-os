# Handoff

The one page that lets a new session on any agent (Codex, Antigravity, Claude Code) carry on from
where the work stands, with the same goals and the same quality bar. Read [AGENTS.md](../../AGENTS.md)
first, then this. Update this page before reporting any task done or blocked: rewrite it in place,
keep it short, and keep secrets and personal data out of it (the repository is public).

This page is notes, not approval. Check the branches and PRs before you rely on it.

## Goal and taste

The WaterLine game inside career-os: a job search you play, by boat. The roadmap is
[ROADMAP.md](ROADMAP.md); how the owner wants the studio run is in
[project-coordinator.md](project-coordinator.md).

- iPhone Safari in portrait first. Also check 1440 and 1920 desktop. No phone landscape.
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

## Where it stands (2026-12-23)

| Work | Where | State |
|---|---|---|
| Smoother edges on phones | #704 | Merged. Frame time on a real iPhone not measured; `?measure` times it |
| Camera stays out of rock | #707, `claude/waterline-camera` | Draft. Checks pass. Measured by simulation, not looked at in a browser. Needs filming on the Mac and the owner's look |
| Black frame on canvas resize | #708, `claude/frame-blink` | Draft until filmed in Safari on the Mac |
| Fit, gap and letter angle on a job page (S4-01) | #700, `claude/project-thread-b74n6k` | Draft. Pictured at 390, 1440 and 1920 in CI WebKit and shown to the owner; waiting for their yes to ship |
| Notes and menu designs (S9-10, S9-11) | #709 | Merged. Owner picked design B, "Skipper's Scraps", with "Iron and brass" sailing buttons (`docs/design/notes-menus/iron.css`). Nothing is built into the game yet |
| Wheelhouse painting (S9-18) | no PR | Needs the Mac |
| Phone speed test (S9-02) | `?measure` on the app | In place. Not yet run on a real iPhone or looked at by eye: S9-04 (Mac) and S9-05 (owner) |
| Broken Coast test sail (S9-03) | `?testsail` on `feat/s9-03-test-sail` | Ready for PR. Six labelled marker buoys in empty water (`BROKEN_COAST_SCALE = 4`, ordinary 37–73 s, longest `Last Watch` ↔ `Bell Marsh` 1:58 at `3.6 u/s`). Checked in macOS WebKit (iPhone 17 Pro, `390×844` DPR 2) and Desktop Chrome Metal (`1440×900`, `1920×1080`) with zero errors; real iPhone run is S9-05 |

## Queue, one at a time

1. **Job page** (#700). Waiting on the owner's yes. Then mark it ready and see it merged.
2. **Notes and menus in the game.** Rows S9-12 onwards (shared paper, headings and buttons; S9-15
   on-screen buttons). Confirm the scope with the owner first.

S9-02 and S9-03 (in PR) are done.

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
- A yes or no on the new job page (#700).
- Deleting the three merged branches named under GitHub cleanup.
- Older calls are the ⚑ rows in [ROADMAP.md](ROADMAP.md) and the list in
  [project-coordinator.md](project-coordinator.md).
