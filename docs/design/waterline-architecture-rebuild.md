# Waterline architecture and living cove rebuild

Track implementation in S12 of the [roadmap](../studio/ROADMAP.md), with the [existing-world priorities](waterline-roadmap.md) first. Three.js remains the shipped web renderer; prioritize a renderer-independent Rust/WASM simulation kernel. Godot is deferred, and other native or web engines remain future options. Compare the same actual authored world, interactions, asset/scene lifecycles, performance, code complexity and agent-native workflows; isolated small-scene tests do not choose the engine.

## Target boundaries

- **Domain:** authoritative deterministic boat, interaction, fishing and
  occurrence/haul state. Stable semantic IDs and explicit commands/receipts.
  The Worker remains authoritative for actual career records and draft evidence.
- **Scene:** Three.js owns rendering, assets, native picking, camera, animation,
  material and scene resources. Components acquire, attach, pause, release
  and dispose explicitly. No gameplay truth in a visual mesh or projected UI.
- **Content:** versioned location definitions and separate source assets with
  calibrated placement, dimensions, support, material/clip/anchor identities,
  collision and navigable approaches. Add a location through content, not
  engine branches. Blueprint and rendered geometry must agree. A future ECS-style location/streaming lifecycle should separate data, simulation ownership and presentation without activating map expansion now.
- **Presentation:** in-world readable actions and live physical animation,
  with accessible fallback and genuine job evidence. Preserve the established
  direct career access and privacy/security contract while revising UX.
- **Studio:** separately owned linked Blender Projects libraries, shared
  color/units/rig, reviewed immutable dependencies and deterministic GLB
  exports. No shared binary merge assumption. Keep source delivery private
  where appropriate; no machine paths, credentials or PII in Git.
- **Engineering:** keep current mandatory checks. Add optional credentialless
  toolchain and standalone workerd checks, real decoded asset/geometry gates,
  fixed simulation traces and deliberately broken controls. No installer,
  default native dependency, protected CI or production trust-boundary changes
  from these experiments without explicit review.

## Research basis, not release acceptance

Both engine adapters completed a native browser interaction slice on Mac
WebKit WebGPU and WebGL2; shared real sailing/fishing and synthetic local
Worker/D1 tests established common correctness. Native PlayCanvas templates
and animation graphs are useful, but the tested adapter required more authored
code and a larger bundle than modular Three.js. Both need game-specific
lifecycle and persistence semantics. No art or physical-device pass was implied.

A linked Blender pilot validated real assets, relocation, dependent-only edits
and failure recovery. A model clearance check caught actual penetrations when
the old simulation route was reported clear. Moving the model by data corrected
sampled collisions; continuous swept clearance remains a separate gate. The
real Millhaven model did not fit the old cove, supporting the larger approved
geography rather than scaling down the town or reusing Bellwatch.

Standalone and Miniflare, on the same pinned workerd executable, matched actual
application routes and all 42 tables / 57 synthetic rows in the tested race and
restart scenario. This is an optional second local oracle, not a replacement
for the full mandatory Miniflare suite or managed D1.

## Order and acceptance

Work streams may prepare independent source and proof concurrently. Merge
small, fully tested slices in dependency order. Keep the shipped legacy cove until any replacement passes functional, geometry, camera, artifact budget, art and browser performance review. Current priority is the existing-world live-aboard loop; expanded geography and new biomes are paused. No new `classic` implementation.
Each player-facing change needs the current project verify skill and matched
390/1440/1920 captures, inspected independently; hold known flaws rather than
presenting an unfinished sample. Real iPhone 17 benchmark and owner acceptance
belong to the coherent milestone, not every internal change.

The target is a large, living cove: Bellwatch stilt structures intimately above
water, extensive Millhaven waterfront and a tangible safe home base aboard the single live-aboard trawler, exterior sailing and first-person aboard. The
experience is exploration, a simple physical fishing loop and subtle unsettling
discoveries. Concept art first, no gratuitous explanatory UI. Keep real role
analysis honest and useful. New mechanics and designs do not become permanent
fixtures merely because they exist in a prior branch.

## Portable and native experiments

- [Native Godot/Bevy results](../../experiments/native-engines/RESULTS.md) record earlier small-scene tests with different platform constraints. They do not establish equal-quality comparisons, production readiness or a migration. Treat native iOS and web delivery as distinct targets.
- Isolated 26-batch captured reference-water replay (30 negative/positive controls; 260 exact batch matches and 52 native height checks) compared the same indexed height samples across TypeScript and Rust/WASM. Median indexed-height Wasm adapter time was 11.71 ms against prior indexed TypeScript 40.20 ms (3.43×) and typed fitter 44.36 ms (3.79×). A subsequent 252-frame numerical shadow compared 621,124 actor heights: cumulative actor query time, including packing and guards, fell from 1,386.21 to 368.24 ms (73.44%); the smaller typed fitter slowed from 174.15 to 335.72 ms. Numerical parity passed, but source preparation/finalization and raw boundary costs leave integrated performance held. These are lab comparisons, not FPS or live owner integration. No active migration or new shipping dependency.
- The cloud-first workflow and portable native shots preserve exact artifact identity without installing the whole development dependency tree on each hardware test. See [cloud sessions](../runbooks/cloud-sessions.md), [toolchains](../runbooks/toolchains.md) and [shots](../runbooks/shots.md).
