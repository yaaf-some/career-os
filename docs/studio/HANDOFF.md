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
- One task at a time and cheap models where they do the job: usage is the budget.

## Where it stands (2026-12-23)

| Work | Where | State |
|---|---|---|
| Smoother edges on phones | #704 | Merged. Frame time on a real iPhone not measured; S9-02 is meant to time it |
| Camera stays out of rock | #707, `claude/waterline-camera` | Draft. Checks pass. Measured by simulation, not looked at in a browser. Needs filming on the Mac and the owner's look |
| Black frame on canvas resize | #708, `claude/frame-blink` | Draft until filmed in Safari on the Mac |
| Fit, gap and letter angle on a job page (S4-01) | #700, `claude/project-thread-b74n6k` | Draft. Owner: wait for the new buttons before it ships |
| Notes and menu designs (S9-10) | #709, `claude/project-thread-wgflgg` | Draft. Owner picked B, "Skipper's Scraps", and wants the sailing buttons rethought |
| Wheelhouse painting (S9-18) | no PR | Needs the Mac |

## Queue, one at a time

1. **S9-02, the phone measuring mode.** No code pushed yet. Plan: `?measure` opens a lazy panel
   (like `TechInspector`); one Start tap runs everything on, then sea material, sky and mist, far
   places, cliffs, edge smoothing, shadows and glow off in turn, then everything on again; about
   3 s to settle and 20 s each; p50 and p95 per run (`summarizeIntervals` in `frameCapture.ts`) and a
   Copy button. Freeze render scaling, block touches, stop if the page is hidden, and mark steps the
   device does not draw. Done when the roadmap row passes.
2. **Sailing buttons, design B** (#709). A few better takes on the buttons shown while sailing, with
   comparison pictures. Suggested, not decided: worn boat hardware, dark iron and tarnished brass,
   stamped lettering, rubbed edges, sinks when pressed, lamp amber on the main action only. Show
   #700 with them. Stays draft until the owner picks.
3. **Notes and menus.** Rows S9-11 onwards, from the owner's pick. Confirm the scope with the owner
   first.

## GitHub cleanup (done 2026-12-23)

Closed #552 and #554 (shipped) and #559 (superseded by sharding in #682). Left open although they
may be out of date: #560 (one brief template for all agents; this page and `AGENTS.md` cover
resuming, the trial it asks for was not run) and #547 (Stage 1 gate; its iPhone check moved to S6).

No branch was deleted. These look safe to delete, if the owner says so:
`claude/ci-ready-for-review`, `cloud/studio-pilot`, `claude/sunken-coral-sunset-shots`,
`dot/waterline-bellwatch-docs` (their work is on `main`), and, losing unmerged work that is no
longer planned, `feat/waterline-landmarks` (shelved shore models), `codex/waterline-light` and
`waterline/engine-ceiling`. Keep the rest.

## Checks

`bash scripts/check.sh` before every PR (`--full` adds build and e2e). PRs open only through the
Agent PR workflow ([cloud-sessions.md](../runbooks/cloud-sessions.md)). Screenshots and the other
evidence a change needs are in `AGENTS.md` rule 3; where no browser or real GPU is available, say
so in the PR.

## Waiting on the owner

- A look at the camera (#707) once it is filmed on the Mac.
- The choice of sailing buttons, which also releases #700.
- Whether to delete the branches listed above.
- Older calls are the ⚑ rows in [ROADMAP.md](ROADMAP.md) and the list in
  [project-coordinator.md](project-coordinator.md).
