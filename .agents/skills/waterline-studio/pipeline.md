# Pipeline detail

## A new model, start to finish (about 8 tool calls)

1. Write `packages/assets/src/<id>/<id>.studio.mjs`: `import { PAL, Piece } from '../../studio/kit.mjs'`, one `Piece` per node the game looks up, `export default function make() { return [pieceA, pieceB] }`. Axes: Z up and +X forward in the source (the finish step turns it into glTF Y up); units are game units (about 3.5 m); origin on the waterline.
2. Register: `node packages/assets/scripts/assets.mjs add <id> --source packages/assets/src/<id>/<id>.studio.mjs --title "<title>"`.
3. Build with the tool variables set (`paths.md`): `bash scripts/assets/build.sh <id> 2>&1 | tail -12`.
4. If the build lists floating parts, move them until they touch (a part sitting on a hull's top face needs its centre at the face height plus half its own thickness). One fix pass is normal.
5. Loader: for flat-coloured parts without textures use `loadFlatGeometries` (`flatGlb.ts`, on #602); for vertex-colour painted parts copy `shaders/trawlerGlb.ts`.
6. Wire it into `boatScene.ts` or `archipelago.ts` after the existing neighbours; keep the procedural fallback.
7. One preset shot, then the gates (`SKILL.md`).

`Piece` helpers that cover most shapes: `box`, `cyl`, `prism`, `dome`, `sphere`, `tube`, `extrude`, `loftX` (a hull or body from cross-section rings), `piling`, `deck`, `rail`, `window` (lit glass, facing is an angle: 0 = +y, π = −y), `lamppost`. `loftX` rings are `[y, z]` points counter-clockwise (right, top, left, bottom); every ring in one loft needs the same point count.

## Texture and wear

- Painted vertex-colour models (trawler, Bellwatch, Millhaven, boats, pines) get wear at runtime: `stylizedMaterial.ts` samples one shared CC0 texture, `apps/web/public/textures/wear.png`, in object space. Rebuild it with `WEAR_SRC=<textures dir> WEAR_OUT=apps/web/public/textures/wear.png blender -b --factory-startup -P packages/assets/studio/wear-atlas.py`. Pass `worn: false` to `createStylizedMaterial` to keep a surface clean.
- Props that need a real baked atlas (sea props, #602): the source exports `texture = 'texture.py'`; `studio/build.mjs` runs `blender -b --factory-startup -P texture.py` after the contact check with `SEAPROPS_IN` and `SEAPROPS_OUT`. `texture.py` paints a 1024 px atlas, UVs per face, and AO plus a wet band into `COLOR_0`. To add a CC0 scan, blend it by AO, curvature and height near the waterline in that script; the GLB stays one atlas.
- Blender runs plain and headless; it takes about 14 s for ten props. Blender gotchas: `blender -b` needs `--factory-startup`; set `Non-Color` on data textures; scale images with `img.scale()` before reading `img.pixels`.

## Shots

- `lookdev:snap` writes `<preset>.png` and `manifest.json` into `--out`. To see a submerged thing (the leviathan sits at −2.45), temporarily raise its depth in `bay.ts`, point a preset camera at it in `worldConfig.ts`, shoot, and revert with the backup you copied first.
- Debugging a shader: replace `material.colorNode` with a `vec3` of the suspect terms (for example foam, fresnel, specular in R, G, B), shoot one preset, and read which colour lines up with the artefact. Restore from a copy. This found the storm discs in two shots; guessing took six.
- A frame that does not change after an edit is a stale build, not a null result: re-run without `--no-build`.

## Known pitfalls

- A `then` callback that calls `draw` before it is defined throws a temporal-dead-zone error when models load early; guard it (`drawReady` in `boatScene.ts`).
- `createBoidsSystem(backend, fish)`, `loadFishGeometry`, `loadLeviathanParts` return null on failure; always keep the fallback.
- Two GLB readers exist (`pipelineGlb.ts` on #602 and `engine/glbKit.ts`); do not add a third.
- Lamp glass must sit on a material named `*_lamp` or `glow`; the loader uses that for the emissive mask.
