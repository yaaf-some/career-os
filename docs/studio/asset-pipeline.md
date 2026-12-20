# Asset pipeline: model to game GLB

One command builds a registered asset from its source to the GLB the game loads:

```sh
scripts/assets/build.sh <id>            # model -> bake -> optimize -> manifest -> sync -> verify
scripts/assets/build.sh --doctor        # which modelling tools this machine has
```

The source file registered for `<id>` picks the path. Both paths end in the same glTF Transform stage, manifest entry and consumer sync (`pnpm assets`, ADR-051), so a Blender asset and a Kiln asset ship the same way.

| Source | Path | Tools |
|---|---|---|
| `src/<id>/<id>.kiln` | Kiln models, auto-UVs an atlas, bakes procedural PBR and AO, then `split-emissive` moves lamp glass onto `<id>_lamp`, then the optimizer | Kiln 0.1.5, Node |
| `src/<id>/<id>.py` | Blender builder script, then the optimizer | Blender 5.x |
| `--raw file.glb` | any other producer (Sculta, Hullyeah, SolidCraft): import the raw GLB, then the optimizer | see below |

## What the game expects of a model

- One node per part, named as the consumer looks it up (`sp_can_buoy`, `trawler` and so on), origin on the waterline, game units (the trawler is about 1.6 long).
- One albedo atlas. AO baked into `COLOR_0` (red channel). The maps the game never samples (normal, ORM, emissive) and tangents are dropped by `split-emissive`.
- Lamp glass on a material whose name ends `_lamp`; the loader turns it into the glow mask.
- Meshopt and quantization, WebP texture: the optimizer does this (`EXT_meshopt_compression`, `KHR_mesh_quantization`, `EXT_texture_webp`).
- Budgets: 350 KB per model and 2000 KB total (`scripts/budget.mjs`), draw calls as before.

## Tools

Installed from each project's own release, sha256 checked against the published sums or the digest GitHub serves for the asset. Nothing installs with `sudo`.

| Tool | Version | Licence | Role | State on the Mac (2026-12-21) |
|---|---|---|---|---|
| Kiln (`tonis2/kiln`) | 0.1.5 | AGPL-3.0 (the tool; the GLBs it writes are ours) | model + atlas + bake + LODs + colliders in one script | works; the whole sea props kit builds from one 94-line script |
| Sculta (`wrong-nebula/sculta`) | 0.4.7 | GPL-3.0 | hard-surface B-rep modelling (bevel, boolean, subsurf) | works; wheelhouse, can buoy, crate built; unwraps per part, so charts overlap across parts |
| Hullyeah (`wrong-nebula/hullyeah`) | 0.4.0 | see its LICENSE | condition, one UV atlas across all parts, QEM LODs, hulls, AO/ORM bake | works; packed 9 parts into 53 charts, no overlap, in 44 ms |
| Jolteon (`wrong-nebula/jolteon`) | built from `main` (no release) | MIT | headless render check with per-part colour and framing telemetry | builds (17 s, `cargo build --release`); reads Sculta and Hullyeah GLBs; reads no Kiln quantized meshes, so render Kiln's unquantized export |
| SolidCraft CLI (`tangency-labs/solidcraft`) | 0.68.0 | Apache-2.0 or MIT | parametric CAD, fillets, glTF export | downloaded and checksum verified; not run yet |
| Baku (`anomalyco/baku`) | 0.7.5 | not stated in the repo | warm headless Blender (`ba`), the fallback for anything the Rust stack can't do | installed; used only for `--help` so far |
| blender-cli (`renezander030/blender-cli`) | 0.9.0 | MIT | JSON-in, JSON-out Blender wrapper with contact sheets | downloaded and checksum verified; not run yet |
| HypBR, Zender, bonedry, rootcause | | | PBR synthesis, a Zig Blender-like engine, rigging, terrain | not set up; HypBR needs pip, Zender has no release, the other two are for later |

Blender stays the fallback: `scripts/assets/build.sh` falls back to the `.py` path, and Baku can run a Blender step warm.

## Measured against Blender (same ten props, same placements)

Sea props kit, built twice on one M-series Mac, same game scene and shots:

| | Blender (`seaprops.py`) | Kiln (`examples/seaprops.kiln`) |
|---|---|---|
| Source | 543 lines of Python | 94 lines |
| Build wall time | 14 s (bpy, includes painting the atlas) | 9.7 s (`pnpm assets build`, 1024 px bake) |
| Triangles | about 1,894 | 1,892 |
| Primitives, textures | 13, 1 atlas | 13, 1 atlas |
| Shipped GLB | 112.1 KB | 97.5 KB |
| Look | hand-painted gouache brush strokes in the atlas | flat palette colour with procedural roughness only; no brush strokes yet |

Where Blender still wins: the painted brush texture, the tuned rocks (Kiln's SDF rocks read darker and larger in the shots), and the alpha-cut fishing net (Kiln's net is a flat 60 per cent plane). Agent tokens and steps were not measured. Draw calls were not re-measured live; the kit still merges into one geometry.

Sculta alone, two props rebuilt to Blender's detail (can buoy 238 triangles against 230, flotsam 136 against 100) needed a Blender step for the atlas and AO. Sculta with Hullyeah replaces that step: Hullyeah's `uv_pack` and `bake_maps` produced one non-overlapping atlas with AO. The Hullyeah bake colours come from the Sculta materials, so painted texture still needs a painter.

Trawler v2 with a Sculta-built wheelhouse swapped in: 6,725 to 7,061 triangles, 66,988 to 69,948 bytes, looks matched in the shots.

## Known gaps

- Kiln does not paint brush strokes. Giving `pbr(color=...)` a low-frequency palette-aware variation, or baking a painted atlas through Hullyeah, is the next step for the Dredge look.
- `scripts/assets/build.sh` does not yet run Hullyeah or Jolteon; they are manual steps in the table above.
- TextureCraft's failed paint was Sculta's per-part UV overlap, not a TextureCraft bug. Repack with Hullyeah first.
