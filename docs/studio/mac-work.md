# Work on the owner's Mac

<!-- Throwaway change to check that a docs-only PR skips CI's code lanes. Not for merging. -->

Some tasks need the Mac: the real GPU and Safari, the iPhone over the cable, image generation, Blender, Xcode. Those rows carry pool `mac` in [ROADMAP.md](ROADMAP.md). Everything else runs in the cloud.

## The problem

A Remote Control session on the Mac acts with the owner's local access (files, signed-in apps, keychain prompts). It rightly refuses work that arrives only as a message from another Claude session, unless the owner's own words come with it. So the coordinator can't hand it a job on its own, and each Mac job has waited for the owner to send a message.

## Recommendation

Make the approved roadmap the hand-off, and have the owner start the Mac work once.

1. **The queue is the roadmap.** Mac tasks are `mac` rows in a stage the owner has approved by merging. A Mac session reads them from the checkout (`node scripts/roadmap.mjs next --pool mac`); it doesn't need a peer's message to know what to do, and nothing a peer says can add to the queue.
2. **The owner starts the run in his own words**, once per sitting: in a Mac session, "work the mac queue", or in a terminal, `scripts/loop.sh` (one fresh Claude session per task, Sonnet, stops at a usage limit, logs to `~/.career-os-loop/`). That is the owner's instruction for every task the run takes, and each task's PR still goes through CI Gate, review and CODEOWNERS.
3. **Move everything else to the cloud.** Code, tests, PRs, CI, docs and research don't need the Mac, so a Mac session only ever holds Mac-only tasks.
4. **Report through the roadmap.** A Mac task finishes like any other: a PR with `[S0-03]` in its title. The coordinator sees it from GitHub, not from the Mac session.

What this deliberately doesn't do: teach Mac sessions to accept work from peer messages. That refusal is the line that keeps text from a web page or another session from acting with the owner's local access, and it should stay.

## Before the first run

- Mark the project trusted in Codex if Codex tasks will run there ([agent-limits.md](agent-limits.md#codex-trust-the-project-once)).
- Consider the Claude sandbox block in [agent-limits.md](agent-limits.md#claude-code-sandbox-owners-claudesettingsjson).
- `scripts/loop.sh` passes `--permission-mode auto` to `claude -p`; set `LOOP_PERMISSION_MODE` if the installed Claude Code names that mode differently.
- The run uses the owner's Pro limits, which the Duet credit doesn't cover; the loop stops at the first usage-limit message and resumes on the next run from the pushed branch.

## From January 8, 2027

Duet stops, so the Mac runs the whole roadmap: `scripts/loop.sh --pool mac,cloud` takes both kinds of row, and a Haiku coordinator pass before each task turns the owner's comments on the Studio status issue into roadmap PRs ([OPERATING-MODEL.md](OPERATING-MODEL.md#after-duet)). The owner starts it when he sits down or before bed; nothing starts it for him.
