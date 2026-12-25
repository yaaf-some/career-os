---
name: waterline-studio
description: How to do WaterLine game and 3D work (models, textures, the ocean shader, look-dev shots, art direction) with the fewest tokens and tool calls. Use for any task that adds or changes a model in packages/assets, the water, lighting or look of the bay, or that needs look-dev screenshots. Not for Worker, API, CI or UI-list work.
---

# WaterLine studio

Read this file only. Open `pipeline.md`, `paths.md` or `look.md` when the step below says so. Everything else (ADRs, roadmaps, old briefs) is already summarised here.

## The stack (fixed: do not re-trial tools)

Sculta (shapes) → contact check → Hullyeah (weld, LODs, hulls) → `finish.mjs` (paint and AO into `COLOR_0`) → glTF Transform optimizer → manifest → sync → verify. Textured props add headless Blender `texture.py` after the contact check (`pipeline.md`). `pnpm assets preview <id>` renders day and dusk pictures in background Blender (build, render, look). `pnpm lookdev:snap` shoots the game.

| Step | One line |
|---|---|
| New asset | `node packages/assets/scripts/assets.mjs add <id> --source packages/assets/src/<id>/<id>.studio.mjs --title "<t>"` |
| Build, sync, verify | `SCULTA=… HULLYEAH=… [JOLTEON=…] bash scripts/assets/build.sh <id>` (tool paths in `paths.md`) |
| Floating parts | the build fails and names the part: seat it (`pipeline.md`); never `--allow-floating` unless the gap is meant |
| Shoot, phone portrait | `pnpm lookdev:snap --out <dir> --presets <a,b>` (default viewport is 393 portrait) |
| Shoot, desktop | `pnpm lookdev:snap --out <dir> --viewport 1920x1080@1 --presets <a,b> --no-build` |

Device frame time: `?lookdev=<preset>&live=1[&day=0..1&swell=0..1]` keeps the preset's camera but runs the real render loop, skips 90 frames, times the next 360 and POSTs `{avgMs, p95Ms, worstMs, dpr, drawCalls, triangles, viewport}` to `/__perf` on the page's own origin (also in `<html data-perf>`). Serve a `VITE_DEMO_MODE=true` build from a small local server that records that POST, then open the URL in the phone's Safari with `xcrun devicectl device process launch --device <id> --terminate-existing --payload-url <url> com.apple.mobilesafari` (the Mac's Wi-Fi address; never commit it). Frame times cap at vsync (16.7 ms), so read `dpr` (the render-scale governor) and `worstMs` for headroom. Storm grade is `day=0.22&swell=1`. Perf-only extras in live mode: `&scale=1..3` pins the render scale and turns the governor off; `&fog=0` drops the fog node (A/B its cost; measured about 2-4% on a Mac GPU, inside noise). One tab only: add `&queue=id2,id3` and the page replaces itself with the next preset after each report, so a run never opens a second Safari tab. Use `node scripts/phone-timing.mjs --device <udid> --host <mac-wifi-ip> [--params "day=0.22&swell=1"] id1,id2,...` (serves the demo build, launches Safari once, prints the table). Never loop `devicectl ... launch` per preset: each launch leaves a new tab.

Presets: `cove-day`, `cove-dusk`, `cove-night`, `harbour`, `bellwatch-dusk`, `bellwatch-day`, `millhaven-day`, `sunken-dusk`, `sunken-day`, `netters-camp`, `lastwatch-dusk`, `lastwatch-day`, `drift-jetty`, `drift-jetty-day`, `drift-jetty-night`, `drift-jetty-storm`, `bell-marsh`, `bell-marsh-day`, `bell-marsh-night`, `bell-marsh-storm`, `storm`, `boat-closeup`. Pass `--no-build` only when the web build is already current; a stale build gives frames that ignore your change (this cost an hour once). `errors: []` in `<dir>/manifest.json` means no console errors. Kill the snap server with `pkill -f "vite.*4174"` before a re-run.

## Work loop

1. Find files in `paths.md`; do not search the repo.
2. Edit the one source or shader. Use Edit or Write, not python heredocs.
3. Build or run the narrowest check (one asset build, one preset). Cap output: pipe through `tail -n 12` or `grep -E "…"`.
4. Look at the pictures yourself (Read the PNG) before saying a look is right. One frame per question; do not read all of them.
5. Run the gates once, at the end (below).

## Gates, in this order

```sh
pnpm exec biome check --diagnostic-level=error apps/web/src packages/assets   # lint
pnpm --filter @career-os/web test                                              # unit tests
pnpm --filter @career-os/web build                                             # build and budgets
node packages/assets/scripts/assets.mjs verify                                 # manifest, if a model changed
bash scripts/check.sh                                                          # what CI runs; the PR will not merge without it
```

`pnpm e2e` (Playwright WebKit) runs in CI; run it locally only when you changed routing, the Stage mount, or touch handling, not for a model or shader. Any change under `apps/web/src/app/world/stage/` also needs `lookdev:snap` frames inspected (ADR-050).

Budgets (`scripts/budget.mjs`): first-load JS 160 KB gzip, lazy chunk 420 KB (three.js is `boatScene`), each model 350 KB and 2000 KB total, CSS 10 KB. iPhone portrait is the primary target: shoot 393 first.

Pictures that judge the look come from the owner's Mac (`docs/runbooks/shots.md`); cloud frames are for catching breakage.

## PR rules

- Branch off `main`. No stacked PRs: if your change needs an unmerged PR's code, push the branch and wait; do not open it.
- Open through Agent PR, with the body in a scratch file: `gh workflow run agent-pr.yml --ref main -f head=<branch> -f "title=…" -F body=@<file>`. Draft first, ready once checks, review and evidence are in; merging follows `docs/studio/OPERATING-MODEL.md` ("Merging"). Never push to `main` or force-push.
- Commit message in a scratch file (`git commit -F`), ending `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; PR body ending `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- Before committing: `git diff --cached -U0 | grep -i -E "/Users/|gmail|192\.168|icloud"` must print nothing (no PII or paths in a public repo). Commit as the GitHub noreply identity (already configured).
- `REVIEW.md`, `.github/`, `.claude/hooks/` and the other paths in `.github/CODEOWNERS` are owner-only: put edits to them in their own PR and say so.

## Look (summary; full brief in `look.md`)

Target is Dredge: intense, dreary, old, worn. Murky grey-green water, low contrast, not glossy; moss and algae at the waterline; rust, grime and chipped paint; darker values and heavier fog at dusk and night; small life (mist, lantern flicker, gulls, ripples). Wear comes from CC0 scans (Poly Haven, ambientCG), never from smooth flat colour. Log every texture's name, URL and licence in `docs/studio/wear-textures.md`.

## Models

Sonnet is the default. Haiku for searches, screenshot capture and listings. Codex for bulk mechanical edits. No ad-hoc subagents for work you can do inline; each one starts cold and re-reads what you know.

## Don't

- Don't re-trial tools: Baku (refuses vertex-colour bake), blender-cli (byte-identical to plain Blender), Zender (no image textures), bonedry (no animation produced) are dropped. Kiln: removed 2026-12-21 (no brush strokes, worse rocks and net).
- Don't read lockfiles, `node_modules`, `.cloudflare/`, `dist*/`, whole `boatScene.ts` (1,300 lines) or `archipelago.ts` (1,000+): grep for the symbol, then read 40 lines around it.
- Don't run long commands in the foreground (builds, snaps over a minute): background them and poll once.
- Don't claim a look without opening a screenshot; don't claim a gate passed without running it.
- Don't read ADRs, the roadmap or concept art unless `look.md` or the task sends you there.
- Don't put keys, tokens, account names or personal paths in the repo, logs or PRs.

## Report (once, at the end)

One message: what shipped (PR numbers and states), what each change looks like (name the shot you looked at), gates run and their results, what is not done and why, and anything the owner must decide. Tables for environments; no recap of the work.

## What this guide cuts

Estimated, not logged (the harness gives no per-call token counts): building the town boats took about 14 tool calls and 9 file reads before this guide: a repo search for the kit API, two reads of the trawler source and loader, one failed build for floating parts, one stale-build snap. With the guide the same job is about 8 calls: paths and the Piece helpers are written down, the floating-part fix is known, and `--no-build` is explained. The largest savings are not reading `boatScene.ts` or `archipelago.ts` whole (about 2,300 lines, 30k+ tokens each) and not re-reading concept art, ADRs and roadmaps.
