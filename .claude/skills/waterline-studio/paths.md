# Paths map

Read this instead of searching. Paths are from the repo root.

## Tools on the Mac

```sh
T=~/Code/career-os-native-tools/trials/rust-3d
export SCULTA=$T/sculta/bin/sculta
export HULLYEAH=$T/stack/hullyeah/bin/hullyeah-v0.4.0-darwin-arm64-metal/hullyeah
export JOLTEON=$T/stack/jolteon/src/target/release/jolteon   # optional; omit and the clay preview is skipped
# Blender: /opt/homebrew/bin/blender (5.x). Textures: ~/Code/career-os-native-tools/textures/ (not in the repo)
# Shots: ~/Code/career-os-native-tools/shots/studio/<topic>/
```

Set the variables in the same command as the build (env does not persist between Bash calls). `scripts/assets/build.sh --doctor` lists what is installed.

## Models (`packages/assets/`)

| What | Where |
|---|---|
| Model sources | `src/<id>/<id>.studio.mjs` (ids on main: `bellwatch`, `millhaven`, `trawler`) |
| Shape kit (`Piece`, palette, helpers) | `studio/kit.mjs` |
| Build, contact check, paint and AO | `studio/build.mjs`, `studio/contact.mjs`, `studio/finish.mjs` |
| Manifest (id → hashed export, budgets) | `manifest.json` |
| Shipped files | `exports/<id>/<id>.<hash>.glb`, copied to `apps/web/public/models/` |
| Wear texture packer | `studio/wear-atlas.py` → `apps/web/public/textures/wear.png` |

Only on unmerged PRs until they land: `studio/regions.mjs` and `texture.py` (atlas path, #602), `seaprops`, `fish`, `leviathan` sources (#602), `boats` (`feat/town-boats`), `pines` (`feat/kit-pines`).

## Game code (`apps/web/src/app/world/stage/`)

| What | File |
|---|---|
| Scene assembly, per-frame `draw`, lighting and fog colours | `boatScene.ts` |
| Water colours by time of day | `boatScene.ts` (grep `uWaterShallow`) |
| Ocean shader and its baked lookups | `shaders/oceanMaterial.ts`, `shaders/oceanLuts.ts` |
| Waves and bobbing | `engine/swells.ts` |
| Shared painted material and the wear texture | `shaders/stylizedMaterial.ts`, `shaders/wearTexture.ts` |
| Cliffs, pines, town placement | `shaders/archipelago.ts` |
| Trawler / towns loaders | `shaders/trawlerGlb.ts`, `shaders/landmarks.ts` |
| Generic GLB reader | `engine/glbKit.ts` |
| Sky, stars, moon, beams | `shaders/skyAndBeams.ts` |
| Look-dev presets (camera, hour, swell) | `engine/worldConfig.ts` |
| World coordinates: towns, docks, islands | `engine/sdf.ts` |
| Procedural fallbacks for every model | `shaders/trawlerMesh.ts`, `shaders/waterfront.ts` |

## Tests

`apps/web/src/__tests__/` (one file per loader and baker, e.g. `oceanLuts.test.ts`, `stage.test.ts`); `packages/assets/test/` (manifest drift, exports load). Add a small test when you add a loader.

## Docs worth opening, only when stuck

`docs/studio/asset-pipeline.md` (tool table and measured numbers), `docs/studio/wear-textures.md` (CC0 log), `apps/web/src/app/world/CONTEXT.md` (stage invariants, long), `docs/design/art-style.md` (look).
