# ADR-050: WaterLine v2 Enclosed Cove, Modern 3D Craft & Look-Dev Workflow

- **Status:** accepted 2026-12-16; amends `ADR-048` and supersedes `ADR-049` (zero-`.glb` constraint) (`docs/design/waterline-grill.md`, round 16)
- **Builds on:** `ADR-044`, `ADR-048`, `ADR-049`, `apps/worker/src/csp.ts`, `apps/web/scripts/budget.mjs`

## Context
Owner review of the W7 build (`1d94e7e`) identified two gaps:

1. **World & pacing direction:** WaterLine should feel larger, slower, heavier, and more ambient — exploring by sailing and doing rather than reading HUD cards. The underwater `Below` and `Seabed` scenes add complexity without serving the core fishing loop, and floating job tags clutter the water by default.
2. **Visual quality ceiling:** Five structural choices in `ADR-049` and `stage/` kept the scene looking like a greybox prototype compared to modern browser 3D demos:
   - Pure primitive geometry (`Cylinder`/`Cone`/`Extrude` rocks, trees, and cabins) with zero `.glb` hero/architecture assets.
   - Missing `scene.environment` IBL, leaving `MeshStandardNodeMaterial` surfaces flat in daylight and dusk.
   - Zero antialiasing (`antialias: false` + `samples: 0` with no post-pass AA) causing jagged edges on Retina displays.
   - Unlit `MeshBasicNodeMaterial` ocean with tiny (`0.018–0.064`) vertical sine waves, static specular direction, and world-space `sin*cos` checkerboard grain.
   - Low-poly sphere clouds on a rigid carousel + uniform `FogExp2` instead of procedural sky clouds and height-aware sea mist.

## Decision

### 1. WaterLine v2 World & Loop (Amends `ADR-048`)
- **Larger enclosed cliff cove (~50–60 unit radius):** Expand the playable bay 3–4× into a cove ringed by cliffs, defined by an inverted/ringed analytical 2D Cove SDF shared between CPU boat physics and TSL water shaders.
- **Two visitable towns:** Replace the single Harbour headland with two distinct cove towns — **Settings Town** (boards, AI allowance, keys, app preferences) and **Content Town** (facts, CV/cover-letter templates, profile/logbook materials).
- **Surface-only depth progression (`Shallow → Deep → Abyss`):** Represent depth across the water surface via a continuous cove bathymetry field (sheltered translucent shallows near shores/towns → deeper slate-teal mid-cove → dark abyssal outer water). **Retire `Below` and `Seabed` completely** (`underwater.ts`, `SunkLog`, dive camera/buttons).
- **Zero default cards — fishing-only retrieval:** Render no floating job cards or pills on the water by default; jobs are surfaced exclusively through simple, tactile fishing minigames at water spots.
- **Heavier, slower feel:** Tune boat kinematics in `stage/engine/worldConfig.ts` (`topSpeed`, `accel`, `drag`, `turnRate`) for deliberate momentum and longer coasting glide.

### 2. Modern Browser 3D Rendering Standards
- **Image-Based Lighting (IBL):** Generate a 1-time procedural sky environment map via `PMREMGenerator` and assign `scene.environment` so wood, wet rock, and painted hulls catch realistic sky bounce and specular highlights at every solar hour (zero external HDRI download).
- **Antialiasing:** Enable TSL `fxaa()` in `renderPipeline.ts` (or `samples: 2` on WebGPU) so masts, roofs, and cliff silhouettes stay crisp under Thermal DRS.
- **True Gerstner Ocean (`weather × shore-distance`):** Upgrade `swells.ts` and `oceanMaterial.ts` to 4–6 directional Gerstner waves (XZ crest displacement + analytical normals) whose amplitude and chop scale with both **weather patterns** and **distance from shore**. Link specular reflections to the live sun/moon vector and replace world-space `sin*cos` grain with screen-space dithering.
- **Procedural Sky & Height Fog:** Replace `SphereGeometry` carousel clouds with a procedural FBM cloud layer in the sky dome shader (1 draw call) and use height-aware TSL fog (low mist hugging the water/horizon while upper sky stays clear).

### 3. CSP-Safe `.glb` Asset Pipeline & Separate Binary Budget (Supersedes `ADR-049` Zero-`.glb`)
- **Low-poly `.glb` hero & architecture assets:** Allow compressed low-poly `.glb` assets (trawler hull, town buildings, modular cliff kit) served from same-origin `public/models/` (or R2) and loaded lazily via `GLTFLoader`. Keep ocean, sky, fog, wake/sonar, and instanced foliage procedural in TSL.
- **Strict CSP preserved (`apps/worker/src/csp.ts`):** Widen `img-src` from `'self' data:` to `'self' data: blob:` so `GLTFLoader` can decode embedded PNG/WebP textures via object URLs. Keep `script-src 'self'` and `worker-src 'none'` unchanged by using uncompressed/quantized `.glb` or pure-JS `MeshoptDecoder` (zero WASM, zero Web Workers).
- **Separate 3D binary budget (`apps/web/scripts/budget.mjs`):** Keep JS budgets unchanged (`<= 160 KB` first-load JS, `<= 10 KB` first-load CSS, `<= 420 KB` gzip per lazy JS chunk) and enforce a separate binary cap for `models/` assets (`<= 350 KB` per asset, `<= 2000 KB` total).

### 4. Deterministic Local + Cloud Look-Dev Contract
- **Shared config & URL presets:** `stage/engine/worldConfig.ts` is the single source of truth for `WorldTuning` and `LOOKDEV_PRESETS` (`?lookdev=<preset>&t=<sec>&hud=1`), freezing the simulation clock, boat pose, camera orbit, solar mix, and swell deterministically.
- **Local feel & GPU profiling:** Run `pnpm --filter @career-os/web dev -- --host` over LAN/Tailscale on iPhone Safari with `?debug` to tune feel sliders live and **Copy Preset JSON** back into `worldConfig.ts`; profile draw calls and frame time in macOS Safari Web Inspector Graphics tab.
- **Cloud visual gate:** Any PR modifying `apps/web/src/app/world/stage/` must run `pnpm lookdev:snap` (headless Chromium at `393×852` DPR `2` → `/tmp/career-os-lookdev/` + `manifest.json`) and inspect the captured PNGs for silhouette, palette, framing, and zero console/shader errors. Never treat cloud SwiftShader FPS as a performance metric.

### 5. Dead-Code Cleanup
- Remove the unrouted legacy 2D SVG world (`World.tsx`, `Port.tsx`, `Sky.tsx`, `Sea.tsx`, `Horizon.tsx`, `Shallows.tsx`, `Deep.tsx`, `Seabed.tsx`, `world.css`, and legacy SVG-only helpers/tests) alongside `Below`/`Seabed` in a dedicated cleanup PR ahead of the WaterLine v2 cove build so agents work against a single, clean 3D codebase.

## Consequences
- `AGENTS.md` Rule 3 includes `pnpm lookdev:snap` for `apps/web/src/app/world/stage/` changes.
- `apps/worker/src/csp.ts` adds `blob:` to `img-src` only (`script-src 'self'` and `worker-src 'none'` remain locked).
- `apps/web/scripts/budget.mjs` tracks `models/` binary assets independently of JS chunks.
