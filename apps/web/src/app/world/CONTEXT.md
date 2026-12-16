# WaterLine World (`apps/web/src/app/world/`)

## Job
Lazy-loaded `/` (`Stage.tsx`, `stage/`), drawn live with Three.js r187 (`WebGPU` with WebGL 2 fallback). The legacy 2D SVG world and the `Below`/`Seabed` underwater dive were retired in WaterLine v2 Phase 1 (`#535`, `ADR-050`), leaving the 3D surface bay (`Harbour`, `Boat`, `Open water`).

## Read Scope
- `docs/design/redesign-plan.md`, `docs/design/art-style.md`, `docs/design/waterline-grill.md`, `docs/adr/ADR-044-three-js-renderer.md`, `docs/adr/ADR-050-waterline-v2-enclosed-cove.md`
- `docs/ui-contract.md` (full-bleed phone viewport, touch & a11y rules)

## The Boat & Living 3D Bay (`W3b` #526, `W3c` #529, `W3d`, `ADR-048`, `ADR-049`, v2 `#535`)
- **Two chunks, poster first:** `router.tsx` lazy-loads `Stage.tsx` (small); `Stage.tsx` shows `art/boat-night-poster.webp` full-bleed (`object-fit: cover`) at once and then `import()`s `stage/boatScene.ts`. All `three/*` (`three/webgpu`, `three/tsl`, `three/addons/tsl/display/BloomNode.js`) and `koota` imports stay strictly inside `apps/web/src/app/world/stage/` (`stage.test.ts` enforces this plus Three.js r187 API lockouts). The scene chunk's budget is `scripts/budget.mjs`'s 420 KB gzip per lazy chunk; `three` is pinned exactly at `0.187.0` (`ADR-044`).
- **Modular ECS simulation & analytical 2D SDF (`stage/engine/`):** `sdf.ts` defines the smooth-min 2D Island SDF (`BAY_ISLANDS`, `islandSdf`, `islandGradient`, `coveShelter`) shared 1:1 with TSL; `swells.ts` holds the 4-wave coastal spectrum; `boatController.ts` runs 60 Hz 2D planar sailing + SDF shoreline sliding + 3-point visual wave slope tracking; `sonar.ts` & `wakeField.ts` drive expanding bay pulses and the `64×64` WebGL 2 wake/sonar fallback; `world.ts` manages `koota` ECS traits (`BoatTrait`, `InputTrait`, `EnvironmentTrait`, `TelemetryTrait`, `SonarTrait`, `BuoyEntityTrait`); `drs.ts` runs 30-frame rolling Thermal DRS (`1.5 → 1.25 → 1.0`); `bridge.ts` throttles telemetry (~15 Hz) to React; `boot.ts` probes `navigator.gpu?.requestAdapter()`, disables 4× MSAA (`antialias: false`), connects `THREE.Timer`, and pauses `renderer.setAnimationLoop(null)` on `document.hidden`. `bay.ts` re-exports simulation helpers alongside surface camera framing (`computeCameraPose` without underwater `belowMix`), buoy/bottle placement, catch timing ring, and the surface-visible 10-segment deep Leviathan patrol (`leviathanPose`).
- **Modular TSL shaders, GPU compute & MRT bloom (`stage/shaders/`):** `oceanMaterial.ts` builds a quantized boat-following `128×128` grid (zero vertex swimming) sampling `wakeSonarCompute.ts` (`128×128` 30 Hz ping-pong `StorageTexture` compute on WebGPU, `64×64` `DataTexture` fallback on WebGL 2) with SDF cove sheltering, dual-scrolling micro-ripples, Schlick Fresnel reflections, Beer-Lambert depth murk, SDF shoreline foam, warm lantern pools, and selective sonar MRT glow; `boidsCompute.ts` simulates `320` bioluminescent fish in 1 `InstancedMesh` draw call (`instancedArray` GPU compute on WebGPU, CPU buffer update on WebGL 2); `renderPipeline.ts` runs single-pass `RenderPipeline` with `mrt({ output, emissive })`, half-res 4-mip selective HDR bloom (`resolutionScale = 0.5`), dread vignette, OLED dithering, `ACESFilmicToneMapping`, and `1024×1024` `PCFShadowMap`; `dryHullMask.ts` masks the trawler deck; `archipelago.ts` batches rocks, pines, and pilings via `InstancedMesh`; `skyAndBeams.ts` sets an explicit opaque `scene.background`, analytic sky dome, stars, moon, and Fresnel-faded additive lighthouse beam.
- **Renderer, iOS PWA polish, bay pulse & `?debug` inspector:** `main.wl` carries `data-shown` (`poster`/`live`), `data-backend`, `data-motion`, `data-xfade`, `data-time`, `data-weather`, and `data-lamp`. Solar tokens from `light.ts` drive sky, fog, water depth, and `meta[name="theme-color"]` continuously (restoring `#040d14` matching `manifest.webmanifest` and `index.html`). Includes `overscroll-behavior: none`, Screen Wake Lock, a dismissible non-standalone iOS A2HS hint, a quiet bottom-right `44×44` bay pulse button (`.wl-pulse-btn`) + automatic pulses on arrival, cast, and letter seal, and a CSP-safe lazy `TechInspector.tsx` (`?debug`).
- **Touch steering, buoys, Dredge catch ring & Logbook:** split-screen touch (`Stage.tsx` `.wl-bay-touch`) uses the bottom 1/3 for a floating joystick and the upper 2/3 for bounded camera orbit; projected `.wl-buoy-tag` pills anchor to floating buoys with orbiting fish (`HIGH_FIT`) and auto-approach into a non-punishing ~1.5s *Dredge* catch timing ring (skipped directly to `WetNote` under Reduce Motion) → unified `Logbook` (`Logbook.tsx`, zero `RowSheet`). `Chart` (`places="four"`), `<nav aria-label="Places">`, and `Cues.tsx` (`gull` and `flotsam`) navigate across `Harbour`, `Boat`, and `Open water`.
- **Look-dev presets & live feel tuning (`stage/engine/worldConfig.ts`, `scripts/lookdev-snap.mjs`):** `worldConfig.ts` defines pure-TS `WorldTuning` (`boat` topSpeed/accel/drag/turnRate, `ocean` waveScale/fogScale) and deterministic `LOOKDEV_PRESETS` (`cove-night`, `cove-day`, `cove-dusk`, `harbour`, `storm`) parsed from `?lookdev=<preset>&t=<sec>&hud=1`. `Stage.tsx` sets `data-lookdev` / `data-lookdev-clean` (hiding HUD/touch overlays for clean captures) and wires `TechInspector.tsx` (`?debug`) to 1-tap preset jumps, live tuning sliders, and **Copy Preset JSON**. Run `pnpm lookdev:snap` to capture all presets headlessly at `393×852` DPR `2` into `/tmp/career-os-lookdev/` with `manifest.json`.

## Invariants
- **Strict isolation:** `three/*` and `koota` stay inside `apps/web/src/app/world/stage/`; `stage.test.ts` guards against bare `three` imports and blocked r187 APIs (`ShaderMaterial`, `onBeforeCompile`, `renderAsync`, `computeAsync`, `PCFSoftShadowMap`, `PostProcessing`, `new Clock`). Keep `apps/web/src/app/world/` strictly lazy-loaded behind `router.tsx` `lazy()`.
- **No invented data:** Every count, card, bottle, and cue comes from `scene.ts` pure projections of API responses (`waitingPlaces`, `cuesFrom`, `lineJobs`, `seaBottles`, `horizonOf`, `harbourLit`, `weatherOf`, `headFor`).
- **The catch is a wet note, not a sheet:** `WetNote` (`Note.tsx`) and `Logbook` (`Logbook.tsx`) use native modal `<dialog>` (`showModal`), keeping real button controls alongside touch gestures (`noteMove`).
- **One-time hints:** `useHints` (`hints.ts`) keeps shown hint names in the Worker (`hints_shown` setting) with a `localStorage` copy and waits for the Worker before showing anything.
- **No signboards & accent contrast:** `--w-link` ensures 4.5:1 contrast across all 12 accents and 4 lights (`light.ts` + `stage/stage.css`).

## Write Scope
- `Stage.tsx`, `Chart.tsx`, `Cues.tsx`, `Ghost.tsx`, `HarbourSheets.tsx`, `InkedPage.tsx`, `Logbook.tsx`, `Logbooks.tsx`, `Note.tsx`, `crossfade.ts`, `hints.ts`, `letter.ts`, `light.ts`, `scene.ts`, and `stage/**`.

## Verification Gate
```sh
pnpm --filter @career-os/web test
pnpm --filter @career-os/web build
pnpm --filter @career-os/web e2e
pnpm lookdev:snap
```

## W4: Open water (`#449`)
- Seaward bottles (`placeBottles`, `BOTTLE_SLOTS`, `EDGE_BOTTLE_SLOT` in `stage/bay.ts`; 3D glass lathe bottles & MRT selective emissive halos in `stage/boatScene.ts`) place up to 4 active drifting applications plus the oldest 28-day quiet edge bottle beyond `OPEN_WATER_THRESHOLD_X`.
- `Stage.tsx` projects `.wl-bottle-tag` micro-tags when visible in the viewport with visual urgency (`data-due`, `data-edge`, pulsing `.wl-bottle-dot`) and zero numbers (`"Waiting"`, `"Nudge ready"`, `"Keep or let go?"`).
- Selecting `Open water` in `Chart` or `<nav aria-label="Places">` sails to `OPEN_WATER_ANCHOR`; tapping a bottle sails within reach and opens the unified `Logbook` (`Logbook.tsx`) on that application (`EdgeCheck` offers 14-day `Keep waiting until ...` or `Let it go` with `Undo`, above `Nudge`).

## W5: Harbour — Lighthouse, Boathouse, Harbour office (`#450`)
- `archipelago.ts` sculpts the Harbour office beside the timber dock alongside Boathouse and tapered Lighthouse, with three independent MRT emissive window uniforms (`lighthouse`, `boathouse`, `office`) driven by `harbourLit()` in `scene.ts` plus cozy dock milestones (`dockMilestone` at `sent >= 1`, `dockPennant` at `sent >= 3` or `replied >= 1`).
- Daily key check (`ADR-046`) outranks low AI allowance, unscanned boards, and unread postings in `harbourLit().lighthouse`, and renders at the top of Lighthouse's paper modal (`HarbourSheets.tsx`) ahead of `UsageToday`, `ScanNow`, `Extraction`, `Boards`, and the 8-week `Tide almanac`.
- `Boathouse` hosts facts, CV templates, and cover-note templates inside `HarbourSheets.tsx`; `Harbour office` shows replies (clearing the unopened reply badge on open) and the 4 search stakes (`Sent`, `Replied`, `Call`, `Offer`).

## W7: Living light and search weather (`#452`)
- `weatherOf(entries, now)` (`scene.ts`) computes calm vs overdue `swell` (`>= 3` follow-ups due or any `>= 7` days late) vs `starry` (not storm-due, application sent within `STARRY_SEND_HOURS = 48`), driving ocean chop, fog density, starfield visibility (`120` stars), and sky cloud drift speed (`shaders/skyAndBeams.ts`).
- `Stage.tsx` advances the solar clock once per minute using `usePlace()` coarse location (`sunAt`) or device clock (`sunFromClock`), wires Chart's `Light` pin (`Your clock`, `Dawn`, `Day`, `Dusk`, `Night`) via `saveLight`, and syncs `data-time` + `data-weather` onto `main.wl`.
- `boatScene.ts` and `archipelago.ts` dim cabin/lighthouse/dock lights to cool daytime slate glass at bright sun, warm twilight skies through dawn/dusk, arc the directional light + sun disc, and keep the surface-visible deep leviathan faintly patrolling (`leviathanPose` `-2.45` calm rising to `-1.65` under overdue swell).
