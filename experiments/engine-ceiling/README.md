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

RESULTS_PLACEHOLDER
