---
name: verify
description: >-
  Plays the app like a player and screenshots it at phone 390 portrait, 1440 and 1920, then has
  you look at every picture before you claim a visible change works. Use before opening or
  marking ready any PR that changes what a player or the owner sees (web app, WaterLine,
  Wheelhouse). Not a replacement for tests or for the owner's iPhone acceptance.
---

# Verify a visible change

Tests prove behavior; they don't prove it looks right. Agents here have reported work as done that a screenshot would have shown wasn't. This skill closes that gap.

## Steps

1. **Run the shots.** From the repo root:
   ```sh
   pnpm verify -- --paths '/,/?stats' --out /tmp/verify
   ```
   Add the paths your change touches (for example `/?debug`). For the Wheelhouse or another app, start it yourself and pass `--url http://127.0.0.1:PORT --wait body`. The script fails on any console or page error and on sideways scroll at phone size.
2. **Look at every PNG** in `/tmp/verify` with your file-reading tool. For each one, check what the task's "Done when" says should be visible, plus: nothing cut off or overlapping, text readable, no black or blank stage, Jobs reachable. Phone is portrait only; there is no landscape check.
3. **Compare** against a run on `main` when the change is visual (`git stash` is denied, so use a second worktree: `git worktree add /tmp/main origin/main`).
4. **Report in the PR body:** which paths and sizes you checked, what you saw, anything you could not check (real iPhone Safari, real GPU frame times). Attach or upload only screenshots of the demo build, which holds fictional data; never of a signed-in session.

## What this is not

- Headless Chromium draws with a software GPU. Frame rates here mean nothing; measure on the Mac pool or the owner's iPhone.
- For the WaterLine scene, get the pictures from the Mac's GPU: `docs/runbooks/shots.md`.
- Passing here is evidence, not acceptance. A stage is accepted on the owner's iPhone.
