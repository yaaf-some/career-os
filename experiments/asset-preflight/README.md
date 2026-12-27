# S12-04: optional calibrated asset and geometry preflight

Read-only, offline authoring gate for either renderer. No engine dependency, package install, new runtime path or required CI. Use a trusted checkout with the existing locked glTF Transform 4.5.1 and MeshoptDecoder 1.3.0. `packages/assets` storage/manifest/build gates still apply; this tests authored spatial semantics, not storage.

From repo root, run the optional test suite and exact public trawler/wharf record:

```sh
node --test experiments/asset-preflight/preflight.test.mjs
node experiments/asset-preflight/calibrate.mjs verify "$PWD" packages/assets/exports \
  experiments/asset-preflight/public-policy.json experiments/asset-preflight/public-record.json \
  a64a16b0724b8fbee1bae5078a6caaa2d317ef479f1f68d3606a5f350409fd19
```

The public baseline uses existing content-addressed assets (trawler 5,134 triangles; wharf 15,032) and their semantic anchors, not new art. It includes unnamed internal render children; semantic roots and referenced nodes must have unique names. The exact wharf also passed the existing optional, independently reviewed Rust static GLB audit. That narrower audit checks decoded buffers/indices and static profile constraints unavailable in this tool; it is not a replacement, nor is that Rust binary required here.

## Calibrate a new trusted asset

Use `public-policy.json` as the schema example: filename relative to the supplied asset directory, roles, direct parent and anchor names, external placement scale, authored facing and support datum, expected named clips with duration and exact target/path set. `stations` optionally binds action roles to calibrated nodes. Support is often the waterplane or mount anchor, **not** minimum vertex Y. glTF coordinates are metres, Y up; actual world matrices and bounds are asset-local (not the game-world placement). Facing and intended external scale are author-declared, not inferred from pixels. Intrinsic mesh/node transforms must not be applied twice.

```sh
node experiments/asset-preflight/calibrate.mjs measure "$PWD" "$ASSET_DIR" "$POLICY" > proposal.json
```

Review the record against accepted authored relationships. Bind its SHA-256 separately in the review; do not auto-regenerate a frozen record to pass. The record stores exact asset and policy SHA, decoder SHA, decoded indexed triangle bounds and counts, transforms, anchor parents, actual key times/endpoints/track-data hashes, and semantic roles. `verify` must receive the reviewed record digest; it checks the asset SHA **before** loading and then remeasures. Unit tests deliberately re-pin mutated bytes in some cases to test the semantic gate separately from the byte gate.

## Static geometry preflight

An explicit scene manifest references that same independently reviewed calibration record, using local asset IDs and actual placement. Example shape:

```json
{
  "schema": 1,
  "calibrationSha256": "<reviewed record SHA>",
  "instances": [{"id":"harbor","asset":"wharf","position":[0,0,0],"yaw":0,"scale":1}],
  "routes": [{"id":"approach","points":[[-2,-6],[-2,-8]],"radius":1.01,"yBand":[-0.4,1.45]}],
  "sights": [{"id":"lamp-sight","from":[0,2,-8],"to":[0,2,-6]}]
}
```

This example illustrates format, not a route acceptance claim. `yaw` is radians about +Y (right-handed; +X east, +Z south); `scale` is a deliberately reviewed scene placement, not embedded root scale. `excludeNodes` can list exact render-node identifiers for hidden authored alternative states; it must be independently reviewed, not used to discard obstacle geometry. Sight endpoints are literal points, inclusive; stop before a target opaque surface if testing whether it is visible. Do not use exclusions to mask an obstruction.

```sh
node experiments/asset-preflight/spatial.mjs "$PWD" "$ASSET_DIR" "$POLICY" \
  "$RECORD" "$REVIEWED_RECORD_SHA" "$SCENE" "$REVIEWED_SCENE_SHA"
```

Exit 0 only if every requested route/sight clears. A blocked check emits exact asset/scene SHA, segment, object, decoded mesh name and distance/hit; invalid or over-budget inputs exit 1, not clear. The engine-neutral API (`loader`, `decodeTriangles`, `createScene`) allows a replay runner to check batches of consecutive pose segments; include overlapping endpoints and sum counters. No silent decimation or ignored remainder.

**Geometry contract.** A static decoded triangle is clipped to the authored world-space vertical band, then its convex projection is tested against the complete planar segment plus disc radius. Grid buckets conservatively include every intersected triangle AABB, including boundary cells; coplanar/vertical projected edges and exact tangency block. Sight checks the finite 3D segment, including coplanar triangles. This continuous **surface** sweep is a conservative disc/band approximation, not the moving rotated hull or filled-solid containment (a route starting entirely inside a hollow volume may not cross its surface). The author must provide separate filled-obstacle/world-boundary rules and actual boat envelope, dynamic pitch/roll/height, pose/replay, terrain, collision and art gates. Alpha textures/material transparency are not modeled; the declared static surfaces are opaque. A clear route cannot certify whole-world navigation.

Bounded: ≤2MB per GLB; ≤512 nodes; decoded view/aggregate accessor and geometry limits; ≤32 assets, 128 placements, 250k placed triangles; ≤2,048 points per route, ≤256 requested checks; 4m grid, capped cell span and 8M total indexing/query operations per scene object. Meshopt count×stride must equal the declared decoded view length before allocation. No skins/morphs, GPU instancing, unsupported geometry extensions, external URIs or unindexed primitives. Only explicit supported compression/quantization/material/texture extensions are accepted. Animation accepts TRS target paths, path-specific accessor types and unit quaternion values; cubic spline derivatives are not quaternions. It uses a trusted existing dependency tree, not hostile upload or full glTF/supply-chain/OS validation. Do not run untrusted project files or substitute a modified decoder. Same-UID concurrent replacement and material/visual/collision completeness are outside this contract.

## Evidence

The fictional fixture uses actual GLBs and decoded animation timestamps. Tests reject wrong valid assets, record and placement hashes, re-pinned changed intrinsic scale, missing semantic role, changed anchor, named clip and decoded duration, route crossings between endpoints, wrong occlusion, inverse orientation and excessive spatial spans. Malformed rotation shape, zero quaternion, cubic key count, position/index semantics, meshopt count mismatch and GPU instancing geometry are deliberate negatives; valid cubic rotation verifies actual value keys. A seeded independent analytical wall oracle checks 400 distances across positive/negative grid boundaries and finite sight endpoints. The private pilot's original problem (409 sampled rigid-hull intersections) supplied one actual outbound route witness: same decoded 35,242 town triangles, old placement blocked against the east clone's south-rear mesh, corrected mirrored placement clears. That new result is **one static route witness**, not a reproduction of all 409 sampled hits or a full harbor qualification. No private pilot assets, paths or receipts are committed.
