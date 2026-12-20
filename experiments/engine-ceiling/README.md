# WaterLine engine ceiling test: Three.js r187 vs Babylon.js 9

A throwaway experiment, not part of the game. It builds the same Bellwatch harbour in both engines,
pushes each as far as it will go toward the Dredge look, and measures speed, smoothness, size and
how big a world each can stream. Nothing here is imported by `apps/`.

## What is in it

- **Shared world** (`src/shared/`): the bay, Bellwatch on stilts, Millhaven, the steam trawler GLB
  with chimney smoke, lamps, a streamed sea region 10x10 chunks of 128 m (1.28 km square, several
  times the bay), three instanced towns (Saltreach, Gannet Rock with a festival, Coldwater), up to
  72 moving boats, gulls and a storm. Both engines draw the same arrays from the same seeds, so the
  differences come from the engines.
- **Three.js page** (`three.html`): WebGPURenderer with TSL and its WebGL2 fallback. Toon banded
  light, painted water with depth bands and foam lines, height fog with lamps glowing through it,
  cascaded shadows, GTAO, bloom, god rays on ultra, clustered lights on WebGPU.
- **Babylon.js page** (`babylon.html`): WebGPUEngine with WebGL2 fallback, deep imports only.
  StandardMaterial with a toon plugin, the same water and fog written once for GLSL and WGSL (so the
  glslang/twgsl CDN is never fetched), cascaded shadows, SSAO2, bloom and ACES, GPU particle smoke,
  thin instances.
- **Babylon Lite probe** (`lite.html`): `@babylonjs/lite` 1.48 with the pieces the harbour needs
  (CSM sun, 64 clustered lamps lighting volumetric fog, thin instances, the trawler). It measures
  what Lite costs to ship and whether it starts. It is WebGPU only.
- **Harness**: quality tiers low/mid/high/ultra, an on-screen frame graph, a scripted bay
  flythrough, a deck walk, and a scale flight across the whole sea region.

## Run it

```sh
cd experiments/engine-ceiling
pnpm install --ignore-workspace
pnpm build
pnpm preview          # serves on the LAN, so a phone on the same Wi-Fi can open it
```

Open `http://<mac-ip>:4173/` and pick a page. URL options:

| Option | Meaning |
| --- | --- |
| `?tier=low\|mid\|high\|ultra` | quality tier (default mid on phones, high on desktop) |
| `?bench=1` | runs the flythrough, the walk and the scale flight, then prints a JSON summary on screen and as `WL_BENCH` in the console |
| `?phases=bay,walk,scale` | which bench phases to run |
| `?webgl=1` | force WebGL2 instead of WebGPU |
| `?start=walk\|scale` | start on the deck walk or the scale flight |
| `?tod=0..1` | afternoon to deep dusk (default 0.72) |
| `?hud=0` | hide the frame graph |

On iPhone (iOS 26 has WebGPU in Safari), open
`three.html?bench=1&tier=mid` and `babylon.html?bench=1&tier=mid`, then the same with `&webgl=1`.

## CI

`.github/workflows/engine-ceiling.yml` type-checks, builds, measures sizes and renders both
engines in Playwright on every push to `waterline/engine-*`: Chromium WebGL2, WebKit (Safari's
engine) and a Chromium WebGPU smoke check. Pictures and the bench JSON land in the run summary and
artifact.

CI runners have no GPU, so every frame time from CI is **software rendering** (SwiftShader in
Chromium, llvmpipe in WebKit). They compare the engines with each other on the same machine; they
say nothing about frame rates on a phone. SwiftShader's WebGPU drops its device on hosted runners,
so the WebGPU run is a smoke check and WebGPU timings come from real hardware.

## Results (Dec 20, 2026)

### Verdict: don't switch. Stay on Three.js and build a thin in-house layer on it.

Weighted the way Yaaf asked: frame-time consistency, smoothness, look and ceiling first, size as a
tiebreaker unless it hurts load time on a phone.

- **Smoothness.** In WebKit (Safari's engine, the iPhone target) neither engine stuttered, but
  Three.js was faster on every phase of the same scene: p95 139 vs 180 ms in the bay, 145 vs
  152 ms on the walk and 136 vs 155 ms on the scale flight (software rendering). It draws the
  streamed world in about half the draw calls. In Chromium, Babylon compiled shaders and fetched
  shader chunks the first time each material came into view, which showed as multi-second hitches
  in earlier runs until those were cached. Three.js compiles up front.
- **Look.** Both reach the same Dredge look from the same shaders: banded toon light, painted
  water with foam lines, height fog with lamps glowing through it, bloom. Babylon's frames read a
  little warmer and foggier at the same settings (its post chain and tone mapping differ), which is
  a tuning difference, not a ceiling. Neither engine limits the look; the art direction does. Babylon's built-in tools (node material editor, inspector) make the
  look faster to tune by hand; Three.js r187 has TSL nodes in code and no editor.
- **Ceiling.** Babylon 9 ships volumetric lighting, clustered lights, a frame graph and Havok in
  the box, and its WebGPU path is the more mature one today. Three.js r187 has clustered lighting,
  CSM, GTAO, bloom, god rays and a volumetric lighting example on WebGPU, which covers what the
  Dredge look needs. On a phone the GPU is the limit long before either engine is.
- **Download.** Three.js 289 KB gzip at start; Babylon 560 KB at start and **764 KB in 106 files**
  over a real run, because it lazy-loads shaders. On a phone over mobile data that is a visible
  extra second or two and the source of the hitches above.
- **Port cost.** The game is on Three.js already. Switching means rewriting every material, the
  water, the fog and the asset pipeline glue, for no gain in smoothness.

**Hybrid worth watching: Babylon Lite.** The Lite probe is 74 KB gzip at start (about a quarter of
the Three.js page) with cascaded shadows, 64 clustered lamps lighting
volumetric fog and Havok available. It is WebGPU-only today and could not start on the CI software
renderer, so it is unproven on iPhone. Re-test it when it has a WebGL2 fallback or after it passes
the iPhone bench.

### Size (Vite production build, tree-shaken)

| Page | What | Files | Raw | gzip | brotli |
| --- | --- | ---: | ---: | ---: | ---: |
| Three.js r187 | at start (JS + trawler GLB) | 5 | 1041 KB | 289 KB | 236 KB |
| Three.js r187 | fetched in a real run | 5 | 1041 KB | 289 KB | 236 KB |
| Babylon.js 9.40 | at start | 7 | 2321 KB | 560 KB | 428 KB |
| Babylon.js 9.40 | fetched in a real run | 106 | 3046 KB | 764 KB | 613 KB |
| Babylon Lite 1.48 probe | at start | 6 | 218 KB | 74 KB | 65 KB |

The Lite row is a probe with fewer features than the other two pages (no custom water, toon or
post), so it shows Lite's floor, not a like-for-like scene.

### Frame times (CI, software rendering, mid tier, 1280x720)

These are from a GPU-less runner. Compare the two engines with each other; do not read them as
phone frame rates.

| Browser | Engine | Phase | p50 | p95 | p99 | Stutters | Draws | First frame |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| WebKit | Three.js | bay flythrough | 116 ms | 139 ms | 149 ms | 0 | 201 | 1663 ms |
| WebKit | Babylon | bay flythrough | 138 ms | 180 ms | 192 ms | 0 | 356 | 1385 ms |
| WebKit | Three.js | deck walk | 131 ms | 145 ms | 150 ms | 0 | 191 | |
| WebKit | Babylon | deck walk | 142 ms | 152 ms | 173 ms | 0 | 341 | |
| WebKit | Three.js | scale flight | 87 ms | 136 ms | 148 ms | 0 | 125 | |
| WebKit | Babylon | scale flight | 128 ms | 155 ms | 166 ms | 0 | 277 | |
| Chromium WebGL2 | Three.js | bay flythrough | 633 ms | 1267 ms | 1483 ms | 1 | 201 | 892 ms |
| Chromium WebGL2 | Babylon | bay flythrough | 733 ms | 1450 ms | 1483 ms | 1 | 356 | 896 ms |
| Chromium WebGL2 | Three.js | scale flight | 667 ms | 933 ms | 1400 ms | 1 | 121 | |
| Chromium WebGL2 | Babylon | scale flight | 783 ms | 883 ms | 1683 ms | 2 | 273 | |

From the eleventh CI run (Dec 20), the first in which both pages draw the same scene. Earlier runs
had a Babylon bug that dropped most houses, decks and trees, so their Babylon numbers flattered it.
Hosted runners vary by 20 to 40 percent between runs, so only compare rows from the same run.
Babylon's draw count includes its extra depth pass for the fog, and it reports about 1.8 times the
triangles because it counts its shadow and depth passes; the scene geometry is the same. Chunk
builds stayed under 16 ms for both.

### World size

The scale flight crosses the whole 1.28 km region with three towns, the festival and up to 72
boats. Streaming kept 37 chunks loaded and chunk builds under 12 ms in both engines, with no load
hitches from the streaming itself. With Three.js the streamed world cost about 200 draw calls at
mid tier, against 270 to 370 for Babylon.

Safe starting budget for iPhone Safari, to confirm with the iPhone bench: the **mid** tier
(chunk radius 3, about 37 chunks of 128 m in view, 32 boats, 8 real lights plus 8 fog lamps,
1024 shadows, about 200 draw calls and 180k triangles). That is a world several times the size of
the bay. Three.js leaves more headroom at the same world size because of the lower draw count.

### WebGPU and iPhone

Safari on iOS 26, iPadOS 26 and macOS Tahoe 26 ships WebGPU (web.dev, Nov 25 2025). Both full
pages use WebGPU when it is there and fall back to WebGL2. CI cannot measure WebGPU (its software
WebGPU drops the device), so the WebGPU numbers need the Mac Safari and iPhone runs.

### Three.js routes

| Route | Build cost | Ceiling |
| --- | --- | --- |
| Plain Three.js | lowest to start; every system (streaming, LOD, physics, input) is hand-wired per feature | high for looks, but the game code grows tangled as the world grows |
| An engine built on Three.js (Needle Engine, Meta IWSDK) | low for what they cover; Needle brings Unity/Blender export, Rapier and progressive LOD; IWSDK brings ECS and Havok in a worker | tied to their editor or XR focus and their licence terms; hobby engines on the forum are not maintained enough |
| **Thin in-house layer on Three.js (recommended)** | a few weeks: chunk streaming, LOD, instancing, buoyancy and input, most of which this test already has in `src/shared/` | the same as plain Three.js, with a world that can keep growing |

### Physics for boats

No library builds in buoyancy, so buoyancy is ours whichever we pick: sample the wave height at a
few hull points and push the hull up, a few KB and the same in any engine. Dredge-style arcade
boats need nothing more. Add a rigid-body engine only if boats need to collide or stack cargo.

| Library | Size (gzip, measured) | Notes |
| --- | ---: | --- |
| Havok (`@babylonjs/havok` 1.3) | ~660 KB | fast, free, works with Three.js too through its own API |
| Jolt (`jolt-physics` 1.1) | ~870 KB | vehicle controller, soft bodies |
| Rapier (`@dimforge/rapier3d-compat` 0.21) | ~1.6 MB (1.15 MB brotli) | deterministic, vehicle controller, WASM inlined as base64 |

### Bars used

- Babylon 9.0 headline demos: clustered lighting, volumetric lighting, frame graph and node
  particles (aka.ms/babylon9CLDemo, aka.ms/babylon9vlDemo, aka.ms/babylon9FGDemo,
  aka.ms/babylon9NPEDemo).
- three.js `webgpu_volume_lighting`, the volumetric lighting pass that works with native lights
  and shadows.

### Sources read

Babylon 9.0 announcement (blogs.windows.com, Mar 26 2026), web.dev on WebGPU in all major
browsers (Nov 25 2025), Needle Engine and Meta IWSDK docs, the discourse.threejs.org game-engine
tag, and a 2026 browser engine comparison on cinevva.com. threejsresources.com could not be opened
from the cloud session or the browser extension, so its engines page was not used.

### Tools and why

- **Vite 8** builds both engines the same way and tree-shakes deep imports.
- **Playwright** drives WebKit and Chromium in CI for free; WebKit is the closest free stand-in for
  iPhone Safari.
- **meshoptimizer's decoder** is bundled for both Babylon builds so nothing is fetched from a CDN.
- **gzip -9 and brotli q11** in `tools/size.mjs` match what a CDN serves.
- **Biome** for lint and format, the repo's own linter.
