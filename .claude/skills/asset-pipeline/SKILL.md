---
name: asset-pipeline
description: Build, check and ship a WaterLine 3D model (buoys, props, the trawler, landmarks) from source to the game's optimized GLB with one command. Use when a task adds or changes a model, rebuilds an export, or compares modelling tools (Kiln, Sculta, Hullyeah, Jolteon, Blender).
---

# Asset pipeline

The full page is [`docs/studio/asset-pipeline.md`](../../../docs/studio/asset-pipeline.md): read it for the tool table, measured numbers and known gaps.

## Run it

```sh
scripts/assets/build.sh --doctor          # which tools are on this machine
scripts/assets/build.sh <id>              # build, sync, verify one registered asset
scripts/assets/build.sh <id> --kiln <path-to-kiln>
```

The source registered for `<id>` picks the path: `src/<id>/<id>.kiln` runs Kiln (model, atlas bake, AO), `src/<id>/<id>.py` runs Blender. Both then run `split-emissive` (Kiln only), the glTF Transform optimizer, the manifest update and `pnpm assets sync` and `verify`.

New asset: `pnpm assets add <id> --source <file.kiln|file.py>` first. Any other producer (Sculta, Hullyeah, SolidCraft): build a raw GLB and run `pnpm assets build <id> --raw <file.glb>`.

## Painted landmarks: the studio path

For Bellwatch, Millhaven and the trawler: write `src/<id>/<id>.studio.mjs` (default export builds a `Piece` from `packages/assets/studio/kit.mjs`), register it with `pnpm assets add <id> --source ...`, and build. The build fails when any part floats; fix the placement, do not pass `--allow-floating` unless the gap is meant. See the studio section of the doc.

## Steps an agent should follow

1. Read the model's brief and the style note: `docs/design/art-style.md`, the concept boards in `docs/design/art-references/`.
2. Write or edit the source. Kiln: `.kiln` pipe script, Y up, metres, origin on the waterline, parts named as the game looks them up (`sp_<kind>`), palette materials, `vcolor_ao()` for AO. Its language reference ships with the release in `docs/language.md`.
3. Build with the command above. Read the summary line (triangles, KB) and the budget check.
4. Look at it: render a preview (`kiln eval <file> --preview out.png`, or Jolteon `jolteon render <glb> --res 600x600 --out out.png` for unquantized GLBs), then shoot it in the game with `pnpm lookdev:snap` at 390x844 at 3x, 1440 and 1920 and look at every picture yourself.
5. Compare with the concept art side by side before calling it done. Optimisation: triangle budget, one atlas, one draw call per kit.
6. Open the PR through Agent PR with the shots attached. Keep the Blender source until the new path matches the approved look.

## Rules of thumb

- Lamp glass must end up on a material named `*_lamp`; the loader reads that as the glow mask.
- Do not ship textures the game never samples (normal, ORM): `split-emissive` drops them.
- Sculta unwraps per part, so its parts overlap in UV space. Atlas-pack with Hullyeah (`uv_pack`) or let Kiln pack it before any painting.
- Kiln's `--quantize` output uses `KHR_mesh_quantization`: Jolteon cannot render it; render the unquantized export.
- Blender (or Baku, the warm Blender daemon) stays the fallback for painted brush textures and anything the Rust tools cannot do.
