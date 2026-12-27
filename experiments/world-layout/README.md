# Broken Coast v1 — neutral layout foundation (#771 / S12-03)

This is versioned **data and an offline geometry contract**, not a second game or a default-world switch. No app imports it. Map B remains 400 × 520 world units; the six existing test-sail markers are unchanged.

## Contract

`broken-coast-v1.json` (schema 1) uses X east, Y up, Z south and radians about positive Y. IDs, not display names or array positions, identify locations, stations and asset profiles.

- `terrain` contains filled polygon masses; `plannedHarborPieces` separates wet decks, dry land, transitions and reserved working water. All but dry pieces exclude navigation. Geometry is provisional, not a finished terrain mesh.
- A location marker, holding approach, low-speed berth and station anchor are separate coordinates. Wheelhouse uses the translated current wharf pose; Bellwatch is an offshore stilt cluster; Millhaven is a shore-parallel 71u plan with only the central 39u represented. The other three destinations are marker-only and cannot claim an actual berth. Existing extra POIs are unplaced, not deleted.
- `placements` and `boat` bind semantic profile IDs to reviewed candidate SHA-256, byte counts and transforms. No candidate model binaries or local file paths are included. A future resolver must obtain the exact approved profile bytes, verify digest/size, decode and calibrate actual roles/anchors, and reject missing or mismatched profiles. These are distinct authored study profiles, **not** current released models or art approval.
- Fifteen undirected routes are stored once; direction is derived. Fishing pockets reserve ≥8u filled-land clearance within .01u of the proposed route. Minimum intermediate reveal counts are obligations at the existing 20s cadence, not authored encounters or proof of visibility. No new lore, listings or catches.
- `validateLayout` checks version, identities, filled geometry, bounds, role references, path/approach coverage and discovery obligations. `createClearance` returns the first blocked polygon/boundary or null for a swept center segment with conservative disk radius. Exact tangency is blocked, including at the map boundary, with a 1e-9u numerical margin. No runtime broadphase or steering resolver.

## Reproduce

From the checkout, on Node 22.24 or later:

```sh
node --test experiments/world-layout/layout.test.mjs
```

The harness imports the actual current TypeScript controller and marker/dock definitions through Node's built-in type stripping and a tightly scoped extension resolver. It uses existing open-sea mode, 60Hz and stock 3.6u/s tuning; the legacy radial SDF is not a collision oracle for this layout. `timing-v1.json` pins the privately measured baseline from #767, against which all 30 directed chart paths and all six continuous represented berth-to-berth paths are checked. Geometry failures, including a cloned profile, direct wharf crossing, marker-only berth, exact tangent and malformed placement, are rejected.

Chart-ring crossings span 35.55–118.72s. Continuous berth-to-berth runs: Wheelhouse→Bellwatch 62.85s, Wheelhouse→Millhaven 60.73s, respective returns 64.17/61.45s, Bellwatch↔Millhaven 78.28s. These are deterministic controller timings, not physical-device results or accepted pacing.

## Separate gates before runtime integration

The private source study additionally decoded 51,429 actual harbor triangles and replayed 144,157 continuous segments, including near-harbor trawler heave/tilt envelopes. These exact-byte model studies are not reproducible from this data-only commit without the reviewed source assets; no mocked mesh is substituted. S12-04's independent verified-byte calibration and spatial checker is the future adapter boundary: feed actual resolved asset instances (position, yaw, scale) and swept routes, including actual vertical clearance at docks. Filled land remains independently authoritative. The old 1.01u controller radius is smaller than the candidate boat's 1.0174u level mesh radius; do not call it a full rendered-hull proof.

S12-08/09 still need the actual collision resolver and edge recovery, terrain/water continuation, authored coastline and other locations, local bathymetry/shelter and storm berth safety, camera and real discoverable content. Millhaven's low berth is weather-held. No final visual, memory, GPU or handset claims. The existing radial world stays untouched until the later integration gate.
