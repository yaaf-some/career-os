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

## Optional portable demo lane (cloud build, Mac capture)

For the standard root/lookdev **synthetic demo** shots only. The same presets,
resolution, native renderer, readiness and error gates run; no production build
or physical-phone claim. Keep the normal lane for native builds, Worker/D1
integration or any unproven path. The Mac needs a standalone, pinned Playwright
capture runner once, not a second full project build or dependency install.
Use an explicitly owned private runner directory with package name
`waterline-native-capture`, `private: true`, and exact
`@playwright/test` dependency matching `apps/web/package.json`; provision its
locked dependencies and matching browsers separately. Never point at another
task's node_modules, a symlinked dependency tree, or a mutable shared donor.

1. In an isolated cloud checkout at the agreed clean committed head, provision
   the frozen toolchain. Pack before tests/builds in the fresh checkout so no
   ignored generated files or local environment inputs can enter the artifact.
   The packer checks all tracked raw source bytes before/after the build and
   rejects all other input paths except the Git metadata and explicitly owned
   workspace dependency roots. Pack a fresh demo build without installing anything
   inside the pack command (Corepack network disabled). Run existing checks
   separately on the same committed source after the pack. Use fresh paths outside
   the repo on writable scratch:
   `python3 scripts/cloud/portable-demo.py pack --repo "$PWD" --head "$SHA" --scratch "$SCRATCH" --archive "$ARCHIVE"`.
   The receipt binds source tree, lock, capture fixtures, versions, exact file
   digests and archive SHA-256. Preserve archive and receipt privately; verify
   the digest independently at the receiver.
2. On the Mac, use a clean source checkout at the **same exact head**, without
   installing its dependencies. Run:
   `node apps/web/scripts/shots.mjs --portable-demo "$ARCHIVE" --portable-sha256 "$VERIFIED_SHA256" --native-runner "$RUNNER" --out "$OUT"`.
   The archive is validated completely before extraction to a unique task-owned
   output; wrong source/lock/digest, missing files, archive size/name/topology
   conflicts or unsafe member types fail closed. The capture serves only verified in-memory static bytes on loopback
   with the same source CSP. It never builds or invokes Vite. The trusted archive
   digest binds the selected build, not an untrusted producer; keep both stages
   task-exclusive. The normal
   `--ref`/checkout lane is unchanged. Do not mix the options.
3. Inspect actual captures and the manifest. The portable receipt records full
   source identity and artifact digest; retain exact source, captures and
   artifact until independent review and durable restoration. There is no
   automatic workspace deletion or retention policy change here.

Pilot on the loading-entry candidate: all 75 cloud and Mac-built static files
were byte-identical; a deliberately flipped archive was rejected before
extraction. Both native WebKit portrait tests passed actual held-model entry and
matched the settled dusk pixels and real undocked pose. The archive plus unpacked
static payload was about 10MB compared with ~603MiB allocated for that Mac
dependency closure. This is allocated demand avoided, not an APFS reclaim
estimate; general multi-platform equivalence remains a candidate-specific gate.
