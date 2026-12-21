# WaterLine model style (shared by every 3D model)

Status: working note, Dec 20 2026. The owner decides the final look; this note only keeps the
models consistent with each other while he judges them. Read with
[art-style.md](art-style.md) (the painted look) and `packages/assets/README.md` (the pipeline).

The aim is Dredge: a painted toy world, not a real one. A model fails if it reads as clean CG
(even bevels, straight lines, uniform materials, photo textures). The first Blender trawler was
turned down for exactly that.

## Shape

- Chunky, slightly wrong timber. Every board, post and beam is a little off true: random lean,
  sag on long spans, uneven lengths (`jit`, `lean` in `waterline_kit.py`). Nothing is perfectly
  square.
- Big readable silhouettes first, then a few props for scale (crates, barrels, rope, lamps).
  Skip detail a phone at 390 px wide cannot see.
- Pilings carry a band of wet dark timber at the water line and moss above it.
- Flat shading (one normal per face). No smoothing groups, no bevel modifiers.
- No outlines. Edges read through lighter trim boards (barge boards, sills, deck edges) painted
  in `trim`, and through the game's rim light.

## Paint (no textures)

- Colour lives in vertex colour `COLOR_0`: RGB is the paint, alpha is baked ambient occlusion
  (0.25 to 1). The game multiplies its own brush texture, warm/cool light split and rim over it
  (`createStylizedMaterial`), so the model carries no textures and no UVs.
- Use the shared palette in `packages/assets/blender/waterline_kit.py` (`PAL`). Muted, warm
  timbers; oxidised copper roofs; rust red for iron and the mill wheel; one warm lamp colour.
  Add a colour to `PAL` rather than inventing one inside a model.
- Two materials only, by name: `paint` (everything) and `glow` (window panes, lanterns, lamp
  glass). The game maps `glow` to its lit window material, which fades by day and lights at dusk.

## Light response

- The models are lit by the game's sun, sky fill and rim, never by baked lighting beyond the AO
  in vertex alpha. Keep surfaces matte (no metalness, roughness 1).
- Baked AO is raycast in Blender with the water plane as a soft occluder, so the underside of
  decks and the feet of pilings sit darker.

## Scale and orientation

- 1 game unit is about 3.5 m. A trawler is about 2 units long; a two-storey house about 1.2 high.
- Origin at the water line. Blender -Y points out to the bay (game +z), +X is the right as seen
  from the bay. The exporter converts Blender Z-up to glTF Y-up.
- Named empties mark points the game drives: `beacon` (lantern light), `bell`, `chimney_N`
  (smoke), `wheel` (mill wheel axle). Keep these names when a model is rebuilt.

## Budgets (iPhone Safari first)

- One draw call per material per model: each export is merged to a single mesh per material.
  Kit pieces (Millhaven) are placed by the game and merged into one geometry at load.
- Triangles: a landmark town up to about 15k (Bellwatch is 10.2k, the Millhaven layout 15.4k), a boat up to about 6k, a prop up to a few hundred.
- One good export per model, through `pnpm assets build <id>` (gltf-transform with meshopt).

## Texel density, if textures are ever added

- None today. If a model ever needs one (a painted sign, a flag), paint it at 128 px per game
  unit to match the brush texture density (`brushScale` 0.45 in the stylized material), keep it
  in the same palette and multiply it over vertex paint.
