# ADR-050: WaterLine v2 Enclosed Cove, Modern 3D Craft & Look-Dev Workflow

Before WaterLine work, read the [owner-approved A/B/C hybrid](../design/art-style.md), inspect the [relevant boards](../design/art-references/README.md) and check the [roadmap](../design/waterline-roadmap.md). The hybrid governs conflicts with earlier briefs.

- **Status:** accepted 2026-12-16; amends `ADR-048` and supersedes `ADR-049` (zero-`.glb` constraint) (`docs/design/waterline-grill.md`, round 16)
- **Amended by:** `ADR-051` (2026-12-20): `script-src` adds `'wasm-unsafe-eval'` for the meshopt decoder; models come from `packages/assets`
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
- **Direct Jobs access (#553, supersedes fishing-only retrieval)** Keep default water free of job cards. Jobs opens every eligible opening in the same Logbook immediately, including during renderer failure. Fishing reveals the same jobs. Proximity casting is opt-in.
- **Heavier, slower feel:** Tune boat kinematics in `stage/engine/worldConfig.ts` (`topSpeed`, `accel`, `drag`, `turnRate`) for deliberate momentum and longer coasting glide.

### 2. Modern Browser 3D Rendering Standards (Featherweight Silhouettes + Frontier TSL)
- **Native Retina Crispness & Non-Stacking AA (`drs.ts`, `renderPipeline.ts`):** Start `ThermalDrsController` at native DPR capped at `2.0` (`2.0 → 1.5 → 1.25 → 1.0` only under sustained thermal load). Use hardware MSAA (`samples: 2` mobile / `4` desktop) **without** stacking `fxaa()` on top; run `fxaa()` wherever `samples` is 0. Proposed 2026-12-23, pending the owner's approval: that includes phones at `2.0`, which draw without MSAA and are upscaled to a `3x` screen, so edges stair-step.
- **Image-Based Lighting (IBL):** Generate a 1-time procedural sky environment map via `PMREMGenerator` and assign `scene.environment` so wood, wet rock, and painted hulls catch realistic sky bounce and specular highlights at every solar hour (zero external HDRI download).
- **Crisp Stylized *Dredge* Ocean (`swells.ts`, `oceanMaterial.ts`):** Drive 5–6 directional Gerstner waves (XZ crest displacement + analytical normals) scaled by **weather × shore-distance** bathymetry (`Shallow` translucent emerald/teal → `Deep` Prussian blue → `Abyss` ink navy). Avoid smooth value-noise FBM mush; use sharp stepped cellular/Voronoi foam bands along the cliff SDF waterline, hull contact, and wake ribbon, with sun/moon-linked faceted specular and screen-space dithering only.
- **Procedural Sculpted Cliff Cove + Baked Vertex AO (`archipelago.ts`, `sdf.ts`):** Replace all `CylinderGeometry` cliff stacks with a displaced ridged-multifractal + terraced-strata cove cliff mesh carrying a load-time baked `aAo` vertex attribute (concavity + waterline proximity). Shade by height + slope + `aAo` (glistening dark wet basalt waterline → striated slate mid-cliff → mossy caps).
- **Unified Painterly TSL Material & Subtle Ink Contours (`stylizedMaterial.ts`, `renderPipeline.ts`):** Shade cliffs, docks, foliage, and hero `.glb` meshes through one stylized TSL material (warm-key / cool-shadow split, wrapped diffuse, crisp rim light, `aAo` crevice darkening, plus one `256×256` procedural brushstroke `CanvasTexture` generated at boot with `0 KB` network cost) paired with a subtle distance-faded depth/normal contour pass and a narrow Fresnel-faded conical lighthouse beam (`skyAndBeams.ts`).
- **Procedural Sky & Height Fog:** Use a procedural FBM cloud layer in the sky dome shader (1 draw call, zero sphere clouds) and height-aware TSL fog (low mist hugging the water/horizon while upper sky stays clear).

### 3. Featherweight `.glb` Hero Pipeline & Separate Binary Budget (Supersedes `ADR-049` Zero-`.glb`)
- **Texture-free low-poly `.glb` hero silhouettes (`<= 40 KB` each, `<= 200 KB` target total):** Use human-sculpted CC0/Meshopt `.glb` meshes strictly for focal hero silhouettes (`trawler.glb`, `lighthouse.glb`, and 2–3 modular coastal buildings for Settings Town & Content Town) under `public/models/` loaded lazily via `GLTFLoader`. Strip heavy PBR image textures (geometry + material slots/vertex colors only) and override materials at load time with the unified stylized TSL material so `.glb` heroes blend seamlessly with procedural cliffs and water.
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
