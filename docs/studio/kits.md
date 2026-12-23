# Kit worlds

A location is a layout file of placed pieces, not a model. A kit GLB holds many small pieces (one top-level node each, with `paint` and `glow` materials and optional anchors). A layout JSON lists where they stand:

```json
{ "pieces": [{ "piece": "house", "at": [x, y, z], "yaw": 1.2, "scale": 1 }] }
```

`planKitWorld(pieces, layout)` in `apps/web/src/app/world/stage/engine/kitWorld.ts` decides how each piece is drawn:

- **Merged chunks** (default): placements merge per material into spatial chunks of `cell` units (0 = one chunk). One draw per material per chunk; three culls each chunk by its bounding sphere.
- **Instances**: a piece placed `instanceFrom` times or more (default 24) becomes one InstancedMesh. Below that, merging costs fewer draws than instancing.
- **Per-piece LOD and cull distances**: optional `lods` in the layout JSON maps a piece name to `{ lodPiece?, lodDistance?, cullDistance? }`. `kitMeshes.ts` returns `updateLod(camera.position)`, which swaps chunks and instanced groups between full and LOD meshes (mutually exclusive, so active draw calls never increase) and hides entries past `cullDistance`.
- `skip` lists anchor-only pieces or ones drawn by their own code (the mill wheel).

`kitMeshes.ts` turns a plan into Meshes and InstancedMeshes. `checkKitBudget` replaces the old single-file cap: per piece 3,500 triangles, per town 18,000 placed triangles, at most 6 chunks and 6 instanced types (`TOWN_BUDGET`), plus optional `maxLodRatio` and `maxLodTriangles` caps. A new location is a layout file plus, only where needed, new pieces.

## Towns on the kit system

- **Millhaven**: `stage/models/millhaven-layout.json`. A long low shore: hut, crane, two open arched sheds (`netshed`, `boatshed`), awnings and the mill wheel, with one straight floating walk (`float`, `pontoon`) along the front so a hull never snags. The town is at its 18,000 triangle budget, so a new piece has to replace an old one. Lamp spill is baked per vertex and its lamps brighten when the boathouse is lit.
- **Bellwatch**: 18 pieces (parametric stilt platforms, bell tower, covered bridge, berth stairs, six houses, ladder, gallery rail, berth and deck props), `stage/models/bellwatch-layout.json`. Measured against the single-model build on the same look-dev presets: draws unchanged (78/91 at 1920, 66/87 at 393), landmark triangles 31,534 to 31,408.
- Each piece is contact-checked on its own, so it must touch the water line: pieces that stand on a deck are built with their floor at local z 0 and placed at deck height in the layout.
- **Last Watch** is a hamlet in `lastwatch-layout.json`: the tower on a crag, five cottages climbing basalt ledges, one railed stair with lamps from the wharf to the tower, and two sheds on the wharf. The `path`, `ramp`, `footing` and `keeper` pieces in the same GLB also serve Galewatch Wreck, so change them with both places in view. The cottages and sheds use the shared `house()` builder with slate-black roofs, so they stay one GLB and two draws. The `stack-n` rock rises over the back left of the rise, so buildings keep to the right of it and its firs climb it. The distant stair is one slab per flight. **Sunken Sun** uses seven houses from two designs in `sunken-layout.json`. Each has its own floor height and facing. Short masonry walls behind the lower houses meet the hillside. A quay stair, two switchback flights and an upper stair connect narrow lanes from the arcade to the belfry. Each lane starts at its local origin and runs along +X. The exported start, end and door anchors let `landmarkClearance.test.ts` check that both detail levels join all seven thresholds to the quay and tower. Inspect `bellwatch-dusk` and `sunken-dusk` in portrait.
- Each placement names its distant piece in `far`. Repeat the name to keep it or use `null` to omit the detail. Both levels are planned at load time and each merges to a paint and a glow draw. Camera distance switches the site to distant pieces beyond 34 units and back inside 30. Each piece gets 800 triangles and each level must fit the site's total cap (8,000 for Last Watch and 7,000 for Sunken Sun).

Sunken Sun also carries its waterfront as reusable pieces (`ss:` prefix from any layout): `quay` and `quay_end` (2.4 and 1.8 runs, each whose origin is the walking line, placed 0.4 above the water), `arcade` (three lit arches), `climb` / `climb_slope` (the solid stair from quay to street), `great_arch`, `crag` / `crag_b` (coral buttresses), `umbrella_pine` / `umbrella_pine_far` and `cypress`.

### Building clearance

The layout height is relative to the island origin. The rendered crown can rise above that origin, especially on the eastern stack. Keep foundations seated in the terrain and occupied floors clear of it. `landmarkClearance.test.ts` checks both levels against the rendered island triangles. Inspect the stair landing and the seaward arcade from both sides as well as from the preset cameras.

## Landscape kit

`packages/assets/src/landscape` holds boulders (three variants) and four sea stacks, all leaning basalt columns, then three cliff pieces (`cliff_face_a`, `cliff_face_b`, `cliff_corner`), a beach strip (`beach_strip`), coastal pines (`pine_small`, `pine_tall`), drift logs, marsh tufts and shingle, plus simplified `_lod1` variants for `rock_a`, `rock_b`, `sea_stack`, `sea_stack_b`, `sea_stack_c`, the cliffs, beach strip and pines (120 KB GLB, 28 pieces, every piece within 600 triangles and every LOD1 at most 65% of its parent). `stage/models/landscape-layout.json` places 163 of them around the non-town islands (`cell: 48` chunks, staying clear of `bell-rise` and `stack-e`). `rock_b`, `rock_c` and `pine_small` are placed 25–26 times each, so the planner instances them; the rest merge into culled chunks. Total placed triangles are 20,004 full / 9,654 LOD1 under `LANDSCAPE_BUDGET` (600 triangles per piece, 24 chunks, 24,000 full / 14,000 LOD1 placed triangles, 0.65 max LOD ratio). `landscape.test.ts` checks the budget, LOD savings, piece caps, that no boulder or stack sits on an island, and that nothing lands on Last Watch or Sunken Sun. Measured on the look-dev presets against the earlier boulder-only kit: `cove-day` 98→101 at 393 and 102→105 at 1920, `cove-dusk` 97→99 and 99→101, `netters-camp` 54→56 and 56→58 (+2 to +3 draws, zero console errors).

## Points of interest from kits alone

`stage/models/outposts-layout.json` places two small points of interest with no new modelling, mixing pieces from three kits (`bw:`, `mh:`, `ls:` prefixes, loaded by `shaders/outpostGlb.ts`): the **Netters' Camp** (a stilt house, a Millhaven cottage, a stair, berth with crates, barrels and a lamp, boulders, tufts, shingle, drift log) in the shallows west of stack-nw, and the **Drift Jetty** off stack-se. Together about 7,000 triangles and 21 placements, in one merged chunk; in a full-bay view they cost about 3 draws (cove-day 99 to 102 at 1920, 95 to 98 at 393). The look-dev preset `netters-camp` frames the camp.

Kit-built places (these and the outposts) share one paint and one window material. The paint draws timber boards on everything except rock, cliff, shingle and beach pieces (`STONE_PIECE` in `engine/glbKit.ts`). `engine/paneLook.ts` tells window panes from lanterns by shape, and each place says which share of its panes burn (`light` in `engine/pois.ts`: the cannery and Galewatch none; Galewatch keeps one marker lamp). Door lanterns stay dark, and the cannery's hall has one lamp whose pool is lit per pixel. Panes are dark glass by day and lit unevenly behind glazing bars after dusk; what burns is baked onto the walls (`lightKitPlace`). The towns and Last Watch keep their own materials.

Three further points of interest live in their own layout files and share one cached kit loader (`engine/pois.ts`, `shaders/poiGlb.ts`, verified by `pois.test.ts`):

- **Saltworks Cannery** (`saltworks-cannery-layout.json`, `(30.5, -14.5)`): abandoned fish cannery on pilings in the empty northeast reach (`cn:`, `mh:`, `bw:`, `ls:`). Its derelict packing hall, office and drying frame are a kit of their own (`packages/assets/src/cannery`, 83 KB). 32 pieces, 12,322 triangles, 1 merged chunk (at most 2 draws when in view). Presets: `saltworks-cannery-day`, `saltworks-cannery-dusk`.
- **Galewatch Wreck** (`galewatch-wreck-layout.json`, `(-33.5, -13.5)`): derelict pre-Last-Watch keeper station on basalt cliffs and a sea stack on the far west shelf (`lw:`, `mh:`, `bw:`, `ls:`). 30 pieces, 5,614 triangles, 1 merged chunk (at most 2 draws when in view). Presets: `galewatch-wreck-day`, `galewatch-wreck-dusk`.
- **Cindercliff Hamlet** (`cindercliff-hamlet-layout.json`, `(-29.5, 22.0)`): huddled cliffside fishing hamlet watching the southwest bay mouth (`bw:`, `mh:`, `ss:` retaining walls, `ls:`). 32 pieces, 10,380 triangles, 1 merged chunk (at most 2 draws when in view). Presets: `cindercliff-hamlet-day`, `cindercliff-hamlet-dusk`.
