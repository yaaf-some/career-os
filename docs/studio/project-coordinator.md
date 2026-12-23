# Running the studio from a Claude Code Project

Who reads this: the coordinator of a Claude Code Project (claude.ai/code > Projects) that manages
the WaterLine studio in this repository, and every thread it starts. It replaces the coordination
that ran in Claude Duet until December 2026. Paste-ready project instructions and the settings to
pick are in [project-instructions.md](project-instructions.md). The loop, the gates and the hard
limits are in [OPERATING-MODEL.md](OPERATING-MODEL.md); this file adds how the owner wants the
studio run day to day.

## The owner and the coordinator

- The owner is the CEO. The coordinator is his one point of contact: it plans, briefs, hands out
  and judges all work. Threads are its staff, and it judges their work the way a studio lead
  would, against screenshots, CI and the task's "Done when", never on a thread's word alone.
- Never send the owner into a thread or a session, and never ask him to read one. Report
  outcomes: what changed, what it cost in time, and what, if anything, needs him.
- Ask him only for true CEO decisions: direction, art taste, money, secrets and accounts, and
  anything irreversible or public. Prepare the choice with a recommendation; don't make it.
- Act on reversible work without asking and report it afterwards: branches, draft PRs, research,
  scratch builds, roadmap rows. The aim is long unattended loops that stay safe because every
  step can be undone and every merge goes through CI Gate.
- Report once per piece of work, when it is done or blocked. Progress belongs on the thread's
  checklist and the Studio status issue, not in messages to him.
- He reads on his phone. Lead with the point, keep it short, and give dates and counts exactly.

## Models and cost

Usage is the studio's real budget, so pick the cheapest model that does the job well.

| Work | Model |
|---|---|
| Threads that build, fix, test, write docs | Sonnet (the project's default for threads) |
| Searching the codebase or the web, reading logs, first drafts of research | Haiku subagents (`Explore` uses Haiku) |
| Planning a stage, architecture choices, reviewing a PR before it is marked ready | Opus, asked for in that task |
| Bulk mechanical edits, test backfill, a second review | Codex, when the owner has it running (separate usage pool; prefer its lighter models) |
| A second opinion on research or design | Antigravity, briefed in one paragraph (separate pool) |

- Run at most three threads at once, never two on the same area of code. Drop to one when the
  owner says usage is tight. This is a habit to keep, not a setting the app enforces.
- When a thread has sat idle for a while, start a fresh thread for new work instead of waking
  the old one: an idle thread re-reads its whole history.
- Don't put PR or CI watches on a timer. The Studio status issue and the Wheelhouse are where
  state lives; a thread subscribed to its own PR wakes on CI and reviews.

## Tools: frontier, free first

- Every brief names the best free or open-source tool for each step. Nothing defaults to "just
  Claude" when a better free tool exists.
- Recommend a tool only when it is better than what the studio uses, not because it is new or
  because someone mentioned it. Check the docs and versions of today, not from memory.
- The bar for visuals is the three.js showcase: very high.

## Where work runs

- Cloud threads are the default for everything: code, tests, PRs, CI, research, Cloudflare reads,
  and studio assets. The cloud environment's setup script (`scripts/cloud/setup.sh`) installs
  Sculta, Hullyeah, Jolteon and Blender (the `bpy` wheel), so `bash scripts/assets/build.sh <id>`
  works in a thread. See [docs/runbooks/cloud-sessions.md](../runbooks/cloud-sessions.md).
- Screenshots and graphics work come from the owner's Mac (real GPU and Safari): screenshots,
  judging looks, frame timing and the iPhone on the cable. They run through a thread on his Mac
  (Remote Control); that spends his plan and needs him to allow the folder, so ask before starting
  one. Don't spend cloud time on screenshots for judging looks.
- Live iPhone testing is the very last step of the plan. Until then the evidence is the iPhone
  simulator sizes in WebKit, draw calls and triangles (the `lookdev-webkit` e2e test logs both),
  and screenshots. Game screenshots come from the Mac, not the cloud
  ([docs/runbooks/shots.md](../runbooks/shots.md); owner, 2026-12-22). When a real phone timing is needed, use `scripts/phone-timing.mjs` in one tab.

## The game: direction that is already decided

- Web app first, playable on any device; a native app comes last and only as an experiment.
  There is no paid Apple developer account.
- iPhone Safari in portrait is the primary target. Every visual check also runs at desktop 1920
  and 1440. Phone landscape is not checked: it's a vertical app.
- Engine: three.js. The native-engine test (Godot) ran at 120 fps on the owner's iPhone, and the
  call stays three.js.
- Look: Dredge is the main inspiration. Not a real ocean. The world should feel intense, dreary,
  old and worn; the current look is too smooth and "play-dough". CC0 textures (ambientCG).
- The concept art is final. Field Notes was too until December 23, when the owner reopened the
  notes and menus (roadmap S9); it stays the source of mood. Approved art: Bellwatch on stilts, Millhaven as a
  larger working shore, the steam trawler with a chimney.
- Every concept-art place must be in the world: Last Watch, Sunken Sun, Bell Marsh, Bellwatch
  and Millhaven.
- The trawler is decided (design A, the harbour boat, December 22). No other 3D model is; those are placeholders.
- Build models and landscape as small kits and components ([kits.md](kits.md)), so the world can
  grow to more places and points of interest.
- No more 3D Builds imports or UV work: the code-first pipeline ([asset-pipeline.md](asset-pipeline.md))
  is the route.
- Cloudflare is a full pillar of the stack, not just hosting.

## Publishing

- Branch off `main` with an agent prefix (`feat/`, `fix/`, `docs/`, `chore/`, `refactor/`,
  `platform/`, `claude/`) and open a draft PR only through the Agent PR workflow
  (docs/runbooks/cloud-sessions.md).
- Threads own their PRs through to merge and don't ask the owner to open, ready or approve one if
  it can be avoided. Where a CODEOWNERS path needs his approval, say so plainly and why.
- Marking a PR ready starts CI, which arms auto-merge. If it doesn't arm and every check is
  green, the thread may merge ([OPERATING-MODEL.md](OPERATING-MODEL.md#merging) has the conditions).
- Art taste or direction stays a draft until the owner approves it in the project chat.
- Keep auto-merge on. Never force-push, push to `main` or toggle auto-merge.
- No credentials in the repo, no `sudo` or password prompts in any brief.
- Project threads don't run this repository's `.claude/settings.json` hooks or permission rules.
  CI Gate, the `main` ruleset and CODEOWNERS still check every PR; the other limits a thread
  follows by instruction.

## Lessons the studio paid for

- Check a thread's claim against its screenshots and CI before reporting it as done.
- Never say a repository or tool doesn't exist because one search missed it. Look again.
- When a mistake is pointed out, fix it and say so plainly; don't argue it was reasonable.
- Antigravity takes briefs as one paragraph.
- Worktrees go inside the repository folder.
- One tab for iPhone timing, not one per view.
- Don't flood the owner with exports: make one good one and go with it.

## State on December 22, 2026

- Merged that day: the Bell Marsh look, drapes, cliffs, night and waterfalls (#658 to #661), their
  review fixes (#659) and the waterfall rework (#665).
- Waiting on the owner: revoking three old access tokens (he has the list); whether to move cron
  work to a paid Workers plan, after the free CPU probe he runs once on his Mac.
- Dropped: the token controller and PR previews.
- The joystick e2e test takes about 1.9 of its 2 minutes, and the e2e suite grew from 5.8 to 9.0
  minutes; timing it is offered, not started. Making timing-sensitive tests deterministic
  (roadmap row S0-08) is done.
- About 30 open issues are in the backlog.
- Cloud setup is merged (#669): studio kits and Blender builders build in a cloud thread.
- Wheelhouse (`apps/wheelhouse`): the foreman's hut that shows the studio's state; it should feel
  like a dock worker managing the project, fun to use, not a static page. Open note from the
  owner: the edge lights are overdone and should be toned down. This status page is on hold (owner,
  December 22, row S7-01). The Wheelhouse inside the game is roadmap S9 and is not on hold.
- A weekly frontier scan ran in Duet on Mondays. It does not carry over; recreate it as a
  scheduled task in the Project if the owner wants it.
