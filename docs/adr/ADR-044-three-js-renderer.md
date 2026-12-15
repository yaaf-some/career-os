# ADR-044: The World is drawn with three.js

- **Status:** accepted 2026-12-15; built in W2 (three.js 0.187.0, the Boat), pending the on-phone test
- **Builds on:** ADR-039, `docs/design/stack-survey.md`

## Context
The World is drawn in SVG and 2D canvas, which cannot give real light, water or fog, and the owner
chose a 2.5D look.

## Decision
The World is drawn with three.js (`WebGPURenderer` with a WebGL 2 fallback, effects in TSL), pinned to
one release and loaded lazily. React and the DOM stay for pages, forms and accessibility. PixiJS would
fake depth and light; OGL would mean writing everything by hand.

## Consequences
- The first change that uses it is the test: the moving boat scene on the Owner's iPhone, within the
  JavaScript budget, stable for several minutes. If it fails, this decision is reopened.
- Upgrading three.js means reading its migration notes; its WebGPU side changes often.
- The end-to-end tests written against the SVG World are replaced with it.
