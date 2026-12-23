# Asset pipeline: model to game GLB

One command builds a registered asset from its source to the GLB the game loads:

```sh
scripts/assets/build.sh <id>            # model -> bake -> optimize -> manifest -> sync -> verify
scripts/assets/build.sh --doctor        # which modelling tools this machine has
```

The source file registered for `<id>` picks the path. Both paths end in the same glTF Transform stage, manifest entry and consumer sync (`pnpm assets`, ADR-051), so a Blender asset and a studio asset ship the same way.

| Source | Path | Tools |
|---|---|---|
| `src/<id>/<id>.studio.mjs` | **The studio path for painted landmark models.** A JS builder (`packages/assets/studio/kit.mjs` helpers) writes Sculta-Pipe; Sculta builds watertight parts; the contact check fails the build if anything floats; Hullyeah welds and writes the LOD chain and collision hulls; `finish.mjs` paints `COLOR_0` and bakes AO; then the optimizer | Sculta 0.4.7, Hullyeah 0.4.0, Node |
| `src/<id>/<id>.py` | Blender builder script, then the optimizer | Blender 5.x |
| `--raw file.glb` | any other producer (Sculta, Hullyeah, SolidCraft): import the raw GLB, then the optimizer | see below |

## Build, render, look

Change the source, build, look at the pictures, and repeat until it reads right. Do this for anything with a natural or uneven shape (rock, tree, plant, creature), where code alone builds blind.

```sh
pnpm assets preview landscape --piece 'sea_stack*,rock_*' --before origin/main   # old above new
pnpm assets preview trawler                                                      # one model
```

Each row is a piece: three angles by day, then three at dusk, with the game's light values, tone mapping and wear texture approximated in plain background Blender (no server, no add-on; a few seconds to a minute). It does not have fog, rain, the real sea or marsh moss strands, so a look is still judged in the game.

## What the game expects of a model

- One node per part, named as the consumer looks it up (`sp_can_buoy`, `trawler` and so on), origin on the waterline, game units (the trawler is about 1.6 long).
- One albedo atlas. AO baked into `COLOR_0` (red channel). The maps the game never samples (normal, ORM, emissive) and tangents are dropped by the optimizer.
- Lamp glass on a material whose name ends `_lamp`; the loader turns it into the glow mask.
- Meshopt and quantization, WebP texture: the optimizer does this (`EXT_meshopt_compression`, `KHR_mesh_quantization`, `EXT_texture_webp`).
- Budgets: 350 KB per model and 2000 KB total (`scripts/budget.mjs`), draw calls as before.

## Tools

Installed from each project's own release, sha256 checked against the published sums or the digest GitHub serves for the asset. Nothing installs with `sudo`.

| Tool | Version | Licence | Role | State on the Mac (2026-12-21) |
|---|---|---|---|---|
| Sculta (`wrong-nebula/sculta`) | 0.4.7 | GPL-3.0 | hard-surface B-rep modelling (bevel, boolean, subsurf) | works; wheelhouse, can buoy, crate built; unwraps per part, so charts overlap across parts |
| Hullyeah (`wrong-nebula/hullyeah`) | 0.4.0 | see its LICENSE | condition, one UV atlas across all parts, QEM LODs, hulls, AO/ORM bake | works; packed 9 parts into 53 charts, no overlap, in 44 ms |
| Jolteon (`wrong-nebula/jolteon`) | built from `main` (no release) | MIT | headless render check with per-part colour and framing telemetry | builds (17 s, `cargo build --release`); reads Sculta and Hullyeah GLBs |
| SolidCraft CLI (`tangency-labs/solidcraft`) | 0.68.0 | Apache-2.0 or MIT | parametric CAD, fillets, glTF export | downloaded and checksum verified; not run yet |
| Baku (`anomalyco/baku`) | 0.7.5 | not stated in the repo | warm headless Blender (`ba`), the fallback for anything the Rust stack can't do | installed; used only for `--help` so far |
| blender-cli (`renezander030/blender-cli`) | 0.9.0 | MIT | JSON-in, JSON-out Blender wrapper with contact sheets | downloaded and checksum verified; not run yet |
| HypBR, Zender, bonedry, rootcause | | | PBR synthesis, a Zig Blender-like engine, rigging, terrain | not set up; HypBR needs pip, Zender has no release, the other two are for later |

Blender stays the fallback: `scripts/assets/build.sh` falls back to the `.py` path, and Baku can run a Blender step warm.

## History

Kiln (`tonis2/kiln` 0.1.5) was trialled on the sea props kit (94 lines against 543, 9.7 s against 14 s, same triangles, 97 KB against 112 KB) and removed on 2026-12-21: it paints no brush strokes, its rocks and net were worse, and Blender plus Sculta and Hullyeah does the painted look. Blender stays the texture step.

## Known gaps

- `scripts/assets/build.sh` does not yet run Hullyeah or Jolteon; they are manual steps in the table above.
- TextureCraft's failed paint was Sculta's per-part UV overlap, not a TextureCraft bug. Repack with Hullyeah first.

## The studio path (Sculta + Hullyeah), proven on Bellwatch

Why it exists: the painted landmarks (Bellwatch, Millhaven, the trawler) are boxes, cylinders and domes with a painted palette, not textured models. `kit.mjs` is the same helper set as the Blender builder (`waterline_kit.py`: `box`, `cyl`, `house`, `piling`, `deck`, `rail`, `lantern`, `window`...), so a source reads the same, but it writes text and needs no Blender.

```sh
pnpm assets add bellwatch --source packages/assets/src/bellwatch/bellwatch.studio.mjs
scripts/assets/build.sh bellwatch                    # Sculta, contact check, Hullyeah, finish, optimize, verify
pnpm assets build bellwatch --allow-floating         # only when a gap is meant
```

Stages and what each one is for:

| Stage | Tool | What it does here |
|---|---|---|
| Geometry | Sculta | One part per (material, colour, jitter). 689 primitives build in 30 ms. |
| Contact check | `studio/contact.mjs` | Fails the build when any primitive does not touch the rest of the model or the water line. Reports where, and how far from the nearest part. |
| Conditioning | Hullyeah | `weld`, LOD chain (LOD1 6,050 and LOD2 3,024 triangles for Bellwatch), collision hulls. Runs in 0.2 s. |
| Paint and AO | `studio/finish.mjs` | Per-face paint with the Blender builder's jitter, flat shading, ray-cast AO into `COLOR_0` alpha, the two contract materials, anchors as named empties. |
| Preview | Blender (`studio/preview.mjs` and `preview.py`) | A day and dusk picture sheet of the raw GLB in `.work/<id>/preview/`. See "Build, render, look" below. `--no-preview` skips it, and a machine without Blender skips it by itself. |
| Optimize | glTF Transform | The same optimizer every other asset uses. |

**The contact check exists because of a real miss:** Bellwatch's turret spire hovered above the house ridge, held up only by a chimney touching its underside. The check now fails on a spire that hovers 8 cm above a slab (a test), and it found five more real gaps in the first Bellwatch port: the footbridge canopy and its three lanterns, the stair handrails, the ladder, and the door lanterns. A bridge held up by one thin part still passes, so look at the shots as well.

### Measured against Blender (Bellwatch, one model)

| | Blender builder | Sculta studio path |
|---|---|---|
| Source to raw GLB, wall time | 2.2 s (Blender 5.3 start included) | about 3 s (node start, contact check, Hullyeah, finish) |
| Triangles | 10,244 | 12,458 (Sculta boxes keep all 12 triangles) |
| Shipped KB | 186 | 207 (budget 350) |
| Draw calls in game (bellwatch-dusk, WebGL2) | 83 | 83 |
| Look in game at 1440x900 | approved | indistinguishable at that size |
| Needs a 1 GB app | yes | no (two static binaries and Node) |
| Catches floating parts | no | yes |

Honest limits: Hullyeah's own AO bake (`bake_maps`) did not finish in 17 minutes on 42 parts at 2048 px, so AO is ray-cast in `finish.mjs`; Hullyeah's decomposition of a stilt village gives 8 hulls at 77% concavity, so collision stays as the game defines it; the LOD chain is generated but the game does not load it yet.
