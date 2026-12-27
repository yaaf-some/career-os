# WaterLine architecture and living cove rebuild

Approved direction: 27 December 2026. Track implementation in S12 of the
[roadmap](../studio/ROADMAP.md). Retain Three.js for this stage, not because
migration is forbidden, but because native PlayCanvas experiments have not
shown net architectural leverage on the real interaction slice. Reconsider
only against the same authored world and quality gates.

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
  engine branches. Blueprint and rendered geometry must agree.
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
small, fully tested slices in dependency order. Keep the old game path until
the actual expanded voyage has passed functional, geometry, camera, artifact
budget, art and browser performance review. No new `classic` implementation.
Each player-facing change needs the current project verify skill and matched
390/1440/1920 captures, inspected independently; hold known flaws rather than
presenting an unfinished sample. Real iPhone 17 benchmark and owner acceptance
belong to the coherent milestone, not every internal change.

The target is a large, living cove: Bellwatch stilt structures intimately above
water, extensive Millhaven waterfront and a tangible safe home base. The
experience is exploration, a simple physical fishing loop and subtle unsettling
discoveries. Concept art first, no gratuitous explanatory UI. Keep real role
analysis honest and useful. New mechanics and designs do not become permanent
fixtures merely because they exist in a prior branch.
