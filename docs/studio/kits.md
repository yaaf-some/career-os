# Kit worlds

A location is a layout file of placed pieces, not a model. A kit GLB holds many small pieces (one top-level node each, with `paint` and `glow` materials and optional anchors). A layout JSON lists where they stand:

```json
{ "pieces": [{ "piece": "house", "at": [x, y, z], "yaw": 1.2, "scale": 1 }] }
```

`planKitWorld(pieces, layout)` in `apps/web/src/app/world/stage/engine/kitWorld.ts` decides how each piece is drawn:

- **Merged chunks** (default): placements merge per material into spatial chunks of `cell` units (0 = one chunk). One draw per material per chunk; three culls each chunk by its bounding sphere.
- **Instances**: a piece placed `instanceFrom` times or more (default 24) becomes one InstancedMesh. Below that, merging costs fewer draws than instancing.
- `skip` lists anchor-only pieces or ones drawn by their own code (the mill wheel).

`kitMeshes.ts` turns a plan into Meshes and InstancedMeshes. `checkKitBudget` replaces the old single-file cap: per piece 3,500 triangles, per town 18,000 placed triangles, at most 6 chunks and 6 instanced types (`TOWN_BUDGET`). A new location is a layout file plus, only where needed, new pieces.

## Towns on the kit system

- **Millhaven**: 17 pieces, `stage/models/millhaven-layout.json`.
- **Bellwatch**: 18 pieces (parametric stilt platforms, bell tower, covered bridge, berth stairs, six houses, ladder, gallery rail, berth and deck props), `stage/models/bellwatch-layout.json`. Measured against the single-model build on the same look-dev presets: draws unchanged (78/91 at 1920, 66/87 at 393), landmark triangles 31,534 to 31,408.
- Each piece is contact-checked on its own, so it must touch the water line: pieces that stand on a deck are built with their floor at local z 0 and placed at deck height in the layout.
- **Last Watch** uses six placements in `lastwatch-layout.json`. Sixteen shallow treads follow the widening face of Bell Rise to a small timber landing. The distant stair follows the same bends in eight steps. **Sunken Sun** uses seven houses from two designs in `sunken-layout.json`. Each has its own floor height and facing. Short masonry walls behind the lower houses meet the hillside. A quay stair, two switchback flights and an upper stair connect narrow lanes from the arcade to the belfry. Each lane starts at its local origin and runs along +X. The exported start, end and door anchors let `landmarkClearance.test.ts` check that both detail levels join all seven thresholds to the quay and tower. Inspect `bellwatch-dusk` and `sunken-dusk` in portrait.
- Each placement names its distant piece in `far`. Repeat the name to keep it or use `null` to omit the detail. Both levels are planned at load time and each merges to a paint and a glow draw. Camera distance switches the site to distant pieces beyond 34 units and back inside 30. Each piece gets 800 triangles and each level must fit the previous model total (1,760 for Last Watch and 1,748 for Sunken Sun).

### Building clearance

The layout height is relative to the island origin. The rendered crown can rise above that origin, especially on the eastern stack. Keep foundations seated in the terrain and occupied floors clear of it. `landmarkClearance.test.ts` checks both levels against the rendered island triangles. Inspect the stair landing and the seaward arcade from both sides as well as from the preset cameras.

## Landscape kit

`packages/assets/src/landscape` holds boulders (three variants), two sea stacks, drift logs, marsh tufts and shingle. `stage/models/landscape-layout.json` places 107 of them around the non-town islands (`cell: 48` chunks). Boulders are placed 18 to 26 times each, so the planner instances the two or three most common; the rest merge into culled chunks. It uses `LANDSCAPE_BUDGET` (24 chunks, 24,000 placed triangles). `landscape.test.ts` also checks that no boulder or stack sits on an island. Measured on the look-dev presets the kit adds about 8 draws in a full-bay view (cove-day 91 to 99 at 1920, 87 to 95 at 393). More landscape pieces (cliff faces, beach strips, pines) follow the same path: model a piece, add layout entries.

## Points of interest from kits alone

`stage/models/outposts-layout.json` places two small points of interest with no new modelling, mixing pieces from three kits (`bw:`, `mh:`, `ls:` prefixes, loaded by `shaders/outpostGlb.ts`): the **Netters' Camp** (a stilt house, a Millhaven cottage, a stair, berth with crates, barrels and a lamp, boulders, tufts, shingle, drift log) in the shallows west of stack-nw, and the **Drift Jetty** off stack-se. Together about 7,000 triangles and 21 placements, in one merged chunk; in a full-bay view they cost about 3 draws (cove-day 99 to 102 at 1920, 95 to 98 at 393). The look-dev preset `netters-camp` frames the camp. A third location is a handful of lines in that file.
