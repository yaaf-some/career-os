# WaterLine screenshots (on the Mac)

Game screenshots come from the owner's Mac, which has a real GPU (owner, 2026-12-22). Cloud
machines draw in software, which drops shadows and postprocessing, so don't use their pictures to
judge the look.

## What one run gives

`apps/web/scripts/shots.mjs` draws eight look-dev presets at three sizes (iPhone portrait in
WebKit, desktop 1440 and 1920 in Chromium): 24 PNGs, `manifest.json` (GPU, backend, draw calls,
triangles, errors) and `sheet.jpg`, one contact sheet of them all. About 80 seconds on an M2. It
exits 1 on a failed shot, a console error, sideways scroll on the iPhone, or a software renderer.

## From a cloud thread

A cloud thread can't run anything on the Mac, so it asks for the shots:

1. Push the branch.
2. Message the project's Mac screenshot thread (or ask the coordinator to) with the branch name,
   and the presets if only some matter.
3. The Mac thread runs the command below, looks at the sheet and attaches it to its reply. The
   file lands in the project's library, where the cloud thread reads it.

The Mac has to be awake with a session connected. If it isn't, say the shots are waiting on it.

## On the Mac

```sh
node apps/web/scripts/shots.mjs --ref claude/my-branch
node apps/web/scripts/shots.mjs --ref main --presets harbour,storm --sizes iphone
node apps/web/scripts/shots.mjs                      # this checkout, as it is
```

`--ref` builds the pushed branch in a throwaway worktree under `.claude/worktrees/` and removes it
afterwards, so uncommitted work is left alone. It runs that branch's install and build scripts on
the Mac: use it for this repository's own branches only. `--out` picks the folder (the default is
`career-os-shots/<commit>` in the temp folder), and `--deadline` the limit in seconds (600).

## Another machine

Any Mac with the repository, `pnpm install`, and
`pnpm --filter @career-os/web exec playwright install chromium webkit` works the same way. On a
machine without a GPU add `--allow-software`; the pictures then lack the full look. Only the Mac
path has been run.
