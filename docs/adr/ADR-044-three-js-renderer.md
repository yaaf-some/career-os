# ADR-044: The World is drawn with three.js

- **Status:** accepted 2026-12-15; built in W2 (three.js 0.187.0, the Boat); **amended 2026-12-16 by `ADR-048`** (moves from 5 sliced raster planes to a pure procedural sculpted 3D continuous bay in `three/webgpu` + TSL)
- **Builds on:** ADR-039, `docs/design/stack-survey.md`

## Context
The World is drawn in SVG and 2D canvas, which cannot give real light, water or fog, and the owner
chose a living 3D look.

## Decision
The World is drawn with three.js (`WebGPURenderer` with a WebGL 2 fallback, effects in TSL), pinned to
one release and loaded lazily. React and the DOM stay for pages, forms and accessibility. PixiJS would
fake depth and light; OGL would mean writing everything by hand.

## Consequences
- `ADR-048` and `W3b` (`#526`) replace W2's 5 flat raster cutouts (`boat-night-*.webp`) with pure procedural sculpted 3D geometry and TSL Gerstner ocean/depth/fog shaders inside the same `420 KB` lazy chunk budget.
- Upgrading three.js means reading its migration notes; its WebGPU side changes often.
- The end-to-end tests written against the SVG World are replaced with it.
