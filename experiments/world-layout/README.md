# Broken Coast v1 — neutral layout foundation (#771 / S12-03)

This is the versioned **expanded-coast content and internal physical domain**, not a second game or a default-world switch. The canonical data moved byte-identically into app content for S12-08; no current scene selects it. Map B remains 400 × 520 world units and the six test-sail markers are unchanged.

## Contract

[`broken-coast-v1.json`](../../apps/web/src/app/world/content/broken-coast-v1.json) (schema 1) uses X east, Y up, Z south and radians about positive Y. IDs, not display names or array positions, identify locations, stations and asset profiles.

- `terrain` contains filled polygon masses; `plannedHarborPieces` separates wet decks, dry land, transitions and reserved working water. All pieces exclude navigation; dry districts must lie strictly inside the named mainland with continuous boundary clearance (concave recesses matter), wet/working-water footprints must avoid filled geological overlap (including an enclosed island), and only transition pieces straddle the wetline. Exact v1 terrain identity/kind is locked. Geometry is provisional, not a finished terrain mesh.
- A location marker, holding approach, low-speed berth and station anchor are separate coordinates. Wheelhouse uses the translated current wharf pose; Bellwatch is an offshore stilt cluster; Millhaven is a shore-parallel 71u plan with only the central 39u represented. The other three destinations are marker-only and cannot claim an actual berth. Existing extra POIs are unplaced, not deleted.
- `placements` and `boat` bind semantic profile IDs to reviewed candidate SHA-256, byte counts and transforms. No candidate model binaries or local file paths are included. A future resolver must obtain the exact approved profile bytes, verify digest/size, decode and calibrate actual roles/anchors, and reject missing or mismatched profiles. These are distinct authored study profiles, **not** current released models or art approval.
- Fifteen undirected routes are stored once; direction is derived. Fishing pockets reserve ≥8u filled-land clearance within .01u of the proposed route. Minimum intermediate reveal counts are obligations at the existing 20s cadence, not authored encounters or proof of visibility. No new lore, listings or catches.
- `validateLayout` checks version, identities, filled geometry, bounds, role references, path/approach coverage and discovery obligations. `createClearance` returns the first blocked polygon/boundary or null for a swept center segment with conservative disk radius. Exact tangency is blocked, including at the map boundary, with a 1e-9u numerical margin. A resident 64u AABB sector index includes solid interiors and exact cell seams. The unindexed mode is a differential oracle. `createExpandedCoast()` exposes routes, point/swept hull clearance, and a motion resolver: a fully clear segment, one clear axis, or stop at the prior pose. The internal `stepBoat` seam runs it before wave/tilt, rejects legacy field/wharf/test-sail mixtures, and leaves all existing callers unchanged.

## Reproduce

From the checkout, on Node 22.24 or later:

```sh
node --test experiments/world-layout/layout.test.mjs
```

The harness imports the actual current TypeScript controller and marker/dock definitions through Node's built-in type stripping and a tightly scoped extension resolver. The shared replay harness runs the actual internal expanded motion resolver at 60Hz and stock 3.6u/s tuning, and independently checks every motion segment with unindexed filled geometry. The legacy radial SDF is not its collision oracle; the old open-sea path remains a deliberate unguarded negative. The same 36-voyage replay is part of ordinary web unit testing. `timing-v1.json` pins the privately measured baseline from #767, against which all 30 directed chart paths and all six continuous represented berth-to-berth paths are checked. Geometry failures, including a cloned profile, direct wharf crossing, marker-only berth, exact tangent and malformed placement, are rejected.

Chart-ring crossings span 35.55–118.72s. Continuous berth-to-berth runs: Wheelhouse→Bellwatch 62.85s, Wheelhouse→Millhaven 60.73s, respective returns 64.17/61.45s, Bellwatch↔Millhaven 78.28s. These are deterministic controller timings, not physical-device results or accepted pacing.

## Separate gates before runtime integration

The private source study additionally decoded 51,429 actual harbor triangles and replayed 144,157 continuous segments, including near-harbor trawler heave/tilt envelopes. These exact-byte model studies are not reproducible from this data-only commit without the reviewed source assets; no mocked mesh is substituted. S12-04's independent verified-byte calibration and spatial checker is the future adapter boundary: feed actual resolved asset instances (position, yaw, scale) and swept routes, including actual vertical clearance at docks. Filled land remains independently authoritative. The old 1.01u controller radius is smaller than the candidate boat's 1.0174u level mesh radius; do not call it a full rendered-hull proof.

The first S12-08 slice has a conservative planar resolver only, with an explicit hard-stop edge policy. S12-08/09 still need composite decoded-mesh collision, velocity-aware edge recovery, terrain/water continuation, authored coastline and other locations, local bathymetry/shelter and storm berth safety, camera and real discoverable content. Millhaven's low berth is weather-held. The finite geological shore distance excludes docks and artificial clipping edges; outside is unknown, not clamped sea. Interior union distance is conservative rather than exact. Legacy radial wave shelter is unchanged until expanded water is integrated. No final visual, memory, GPU or handset claims. The existing radial world stays untouched until the later integration gate.
