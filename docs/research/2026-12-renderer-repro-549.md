# Renderer Reproduction & WebGPU vs WebGL2 Timing (#549)

**Date:** 2026-12-22
**Base SHA:** `45a35943` (`origin/main`, includes `#639` governor warm-up, `#640` one-tab preset queue, `#641` storm/cannery polish)
**Build:** `VITE_DEMO_MODE=true` production demo bundle (`apps/web/dist-demo`, `three@0.187.0`)
**Mode:** `?lookdev=<preset>&live=1` (90-frame warm-up skipped, next 360 animation callbacks timed; `scale=2` pins the render scale and disables DRS)

## Summary

- **Blank refresh:** Not reproduced (8/8 Chromium WebGPU, 8/8 Chromium WebGL2, 5/5 WebKit WebGPU, 5/5 WebKit WebGL2, 12/12 iPhone 17 Simulator Safari loads). Every load reached `data-shown="live"`, `data-landmarks="ready"`, and `data-pois="ready"` with non-zero canvas size and `0%` black pixels.
- **Texture instability:** Not reproduced in steady-state live frames on Chromium or WebKit (both backends). Across 10 live frames at `scale=2`, upper-half (cliffs/buildings) max frame-to-frame luminance delta (0–255) was `0.37–0.73` on `sunken-dusk`/`millhaven-day` and `2.75–2.99` on `bellwatch-dusk` (lighthouse beam and chimney smoke cross that band; WebGPU and WebGL2 matched closely).
- **Black flashes:** Not reproduced (`0%` black pixels across every frame of delayed-GLB swap-in with `/models/*.glb` delayed 700 ms, steady-state live frames, `visibilitychange` hide/resume, and portrait↔landscape resize on both Chromium backends).
- **Blur vs low resolution:** Perceived blur matches **low render scale**, not a shader or WebGPU rendering failure. At matched scale, WebGPU and WebGL2 have essentially identical Laplacian-variance edge sharpness (below). On the iPhone 17 Simulator Safari with DRS enabled (`scale` unset), `bellwatch-dusk` and `lastwatch-dusk` stepped down from `dpr=2` to `dpr=1` (upscaled 3× onto the 402×714@3 viewport), producing visibly soft output matching the reported blur; `sunken-dusk` and `storm` stepped down to `dpr=1.5`.

## Blur vs Low Resolution (Chromium Metal, `393×852@2`)

Edge sharpness measured via Laplacian variance on downsampled grayscale captures (`scale=1` vs `1.5` vs `2`):

| Preset | Backend | Render scale | Canvas (px) | Mean luma | Std luma | Laplacian var |
|---|---|---:|---|---:|---:|---:|
| `bellwatch-dusk` | `webgpu` | 1.0 | 393×852 | 53.33 | 23.39 | 142.43 |
| `bellwatch-dusk` | `webgpu` | 1.5 | 589×1278 | 52.43 | 23.49 | 164.49 |
| `bellwatch-dusk` | `webgpu` | 2.0 | 786×1704 | 51.88 | 23.56 | 210.87 |
| `bellwatch-dusk` | `webgl2` | 1.0 | 393×852 | 53.29 | 23.37 | 141.37 |
| `bellwatch-dusk` | `webgl2` | 1.5 | 589×1278 | 52.39 | 23.53 | 164.59 |
| `bellwatch-dusk` | `webgl2` | 2.0 | 786×1704 | 51.80 | 23.62 | 210.60 |
| `boat-closeup` | `webgpu` | 1.0 | 393×852 | 50.39 | 24.71 | 252.68 |
| `boat-closeup` | `webgpu` | 1.5 | 589×1278 | 50.61 | 25.67 | 322.04 |
| `boat-closeup` | `webgpu` | 2.0 | 786×1704 | 50.25 | 25.12 | 429.64 |
| `boat-closeup` | `webgl2` | 1.0 | 393×852 | 50.76 | 25.45 | 267.97 |
| `boat-closeup` | `webgl2` | 1.5 | 589×1278 | 50.50 | 25.28 | 328.18 |
| `boat-closeup` | `webgl2` | 2.0 | 786×1704 | 50.35 | 26.06 | 457.22 |

Dropping from `2.0×` to `1.0×` lowers edge sharpness by **32%** on `bellwatch-dusk` and **41%** on `boat-closeup`. In `apps/web/src/app/world/stage/engine/drs.ts`, recovery requires 180 consecutive frames `< 12.0 ms`, so on any 60 Hz vsync display (`~16.67 ms`) a drop to `1.5×` or `1.0×` is permanent for the session. In `renderPipeline.ts`, `nativeSupersampled` is also computed once at pipeline boot (`dpr >= 1.5`), so a device that boots at `2.0×` and later drops to `1.0×` renders without FXAA as well.

No code change was made under `apps/web/src/app/world/stage/` in this PR because no rendering failure reproduced and changing DRS thresholds is a policy choice best made after physical iPhone data.

## Live Timing: WebGPU vs WebGL2 (Matched Settings)

Note: Frame times are animation callbacks (`requestAnimationFrame`), capped at 60 Hz vsync (`16.67 ms`). Read `worstMs` and `dpr` for headroom.

### 1. Chromium (macOS Metal, `393×852@2`, `scale=2`, 0 console errors)

| Preset | Backend | Avg (ms) | p95 (ms) | Worst (ms) | Scale | Draws | Triangles |
|---|---|---:|---:|---:|---:|---:|---:|
| `bellwatch-dusk` | `webgpu` | 16.67 | 16.70 | 16.80 | 2 | 77 | 306,791 |
| `bellwatch-dusk` | `webgl2` | 16.67 | 16.80 | 16.80 | 2 | 77 | 306,791 |
| `millhaven-day` | `webgpu` | 16.67 | 16.70 | 16.80 | 2 | 81 | 294,091 |
| `millhaven-day` | `webgl2` | 16.67 | 16.70 | 16.80 | 2 | 81 | 294,091 |
| `lastwatch-dusk` | `webgpu` | 16.67 | 16.70 | 16.80 | 2 | 82 | 298,875 |
| `lastwatch-dusk` | `webgl2` | 16.67 | 16.70 | 16.80 | 2 | 82 | 298,875 |
| `sunken-dusk` | `webgpu` | 16.67 | 16.80 | 16.80 | 2 | 72 | 241,879 |
| `sunken-dusk` | `webgl2` | 16.67 | 16.70 | 16.80 | 2 | 72 | 241,879 |
| `bell-marsh` | `webgpu` | 16.67 | 16.80 | 16.80 | 2 | 57 | 246,141 |
| `bell-marsh` | `webgl2` | 16.67 | 16.80 | 16.80 | 2 | 57 | 246,141 |
| `bell-marsh-storm` | `webgpu` | 16.67 | 16.70 | 16.80 | 2 | 58 | 251,251 |
| `bell-marsh-storm` | `webgl2` | 16.67 | 16.70 | 16.80 | 2 | 58 | 251,251 |
| `drift-jetty` | `webgpu` | 16.67 | 16.80 | 16.80 | 2 | 61 | 241,139 |
| `drift-jetty` | `webgl2` | 16.67 | 16.80 | 16.80 | 2 | 62 | 241,207 |
| `netters-camp` | `webgpu` | 16.67 | 16.70 | 16.80 | 2 | 58 | 246,577 |
| `netters-camp` | `webgl2` | 16.67 | 16.70 | 16.80 | 2 | 58 | 246,577 |
| `saltworks-cannery-dusk` | `webgpu` | 16.67 | 16.70 | 16.80 | 2 | 59 | 273,753 |
| `saltworks-cannery-dusk` | `webgl2` | 16.67 | 16.70 | 16.80 | 2 | 59 | 273,753 |
| `galewatch-wreck-dusk` | `webgpu` | 16.67 | 16.70 | 16.80 | 2 | 63 | 268,045 |
| `galewatch-wreck-dusk` | `webgl2` | 16.67 | 16.70 | 16.80 | 2 | 63 | 268,045 |
| `cindercliff-hamlet-dusk` | `webgpu` | 16.67 | 16.80 | 16.80 | 2 | 55 | 256,373 |
| `cindercliff-hamlet-dusk` | `webgl2` | 16.67 | 16.80 | 16.80 | 2 | 55 | 256,373 |
| `cove-dusk` | `webgpu` | 16.67 | 16.80 | 16.80 | 2 | 98 | 282,153 |
| `cove-dusk` | `webgl2` | 16.67 | 16.80 | 16.80 | 2 | 98 | 282,153 |
| `storm` | `webgpu` | 16.67 | 16.70 | 16.80 | 2 | 83 | 273,335 |
| `storm` | `webgl2` | 16.67 | 16.70 | 16.80 | 2 | 83 | 273,335 |
| `boat-closeup` | `webgpu` | 16.67 | 16.70 | 16.80 | 2 | 75 | 256,195 |
| `boat-closeup` | `webgl2` | 16.67 | 16.80 | 16.80 | 2 | 75 | 256,195 |

### 2. WebKit (`webkit-2405`, Safari engine, `393×852@2`, `scale=2`)

WebKit exposed a non-fallback WebGPU adapter and used real `webgpu` on automatic selection. Average and p95 times matched WebGL2 at vsync, while WebGPU showed higher single-frame tail spikes (`worstMs` up to `39.00 ms` vs `23.00 ms` on WebGL2).

| Preset | Backend | Avg (ms) | p95 (ms) | Worst (ms) | Scale | Draws | Triangles |
|---|---|---:|---:|---:|---:|---:|---:|
| `bellwatch-dusk` | `webgpu` | 16.67 | 18.00 | 19.00 | 2 | 76 | 306,785 |
| `bellwatch-dusk` | `webgl2` | 16.67 | 18.00 | 19.00 | 2 | 76 | 306,785 |
| `millhaven-day` | `webgpu` | 16.71 | 18.00 | 39.00 | 2 | 74 | 293,729 |
| `millhaven-day` | `webgl2` | 16.67 | 18.00 | 19.00 | 2 | 74 | 293,729 |
| `lastwatch-dusk` | `webgpu` | 16.67 | 18.00 | 22.00 | 2 | 79 | 298,567 |
| `lastwatch-dusk` | `webgl2` | 16.66 | 18.00 | 19.00 | 2 | 79 | 298,567 |
| `sunken-dusk` | `webgpu` | 16.70 | 19.00 | 30.00 | 2 | 54 | 240,243 |
| `sunken-dusk` | `webgl2` | 16.67 | 18.00 | 19.00 | 2 | 54 | 240,243 |
| `bell-marsh` | `webgpu` | 16.67 | 18.00 | 27.00 | 2 | 54 | 245,563 |
| `bell-marsh` | `webgl2` | 16.67 | 18.00 | 23.00 | 2 | 54 | 245,563 |
| `drift-jetty` | `webgpu` | 16.67 | 18.00 | 32.00 | 2 | 55 | 240,057 |
| `drift-jetty` | `webgl2` | 16.67 | 18.00 | 20.00 | 2 | 55 | 240,057 |
| `netters-camp` | `webgpu` | 16.67 | 18.00 | 20.00 | 2 | 55 | 245,999 |
| `netters-camp` | `webgl2` | 16.67 | 18.00 | 19.00 | 2 | 55 | 245,999 |
| `cove-dusk` | `webgpu` | 16.66 | 18.00 | 21.00 | 2 | 76 | 279,173 |
| `cove-dusk` | `webgl2` | 16.67 | 18.00 | 19.00 | 2 | 76 | 279,173 |
| `storm` | `webgpu` | 16.67 | 18.00 | 24.00 | 2 | 65 | 271,699 |
| `storm` | `webgl2` | 16.67 | 18.00 | 19.00 | 2 | 65 | 271,699 |
| `boat-closeup` | `webgpu` | 16.67 | 19.00 | 31.00 | 2 | 62 | 254,395 |
| `boat-closeup` | `webgl2` | 16.67 | 19.00 | 19.00 | 2 | 62 | 254,395 |

### 3. Xcode iPhone 17 Simulator Safari (`402×714@3`, one-tab `queue=`)

Automatic selection fell back to **`webgl2`** in the iOS Simulator (no hardware WebGPU adapter exposed). No separate WebGPU vs WebGL2 comparison is possible inside the simulator.

| Preset | Mode | Backend | Avg (ms) | p95 (ms) | Worst (ms) | Scale | Draws | Triangles |
|---|---|---|---:|---:|---:|---:|---:|---:|
| `bellwatch-dusk` | `scale=2` | `webgl2` | 18.26 | 28.00 | 44.00 | 2 | 78 | 307,025 |
| `millhaven-day` | `scale=2` | `webgl2` | 16.77 | 20.00 | 34.00 | 2 | 74 | 293,729 |
| `lastwatch-dusk` | `scale=2` | `webgl2` | 18.26 | 25.00 | 99.00 | 2 | 82 | 298,875 |
| `sunken-dusk` | `scale=2` | `webgl2` | 16.67 | 18.00 | 28.00 | 2 | 54 | 240,243 |
| `bell-marsh` | `scale=2` | `webgl2` | 17.04 | 21.00 | 42.00 | 2 | 58 | 251,587 |
| `cove-dusk` | `scale=2` | `webgl2` | 16.84 | 18.00 | 45.00 | 2 | 76 | 279,173 |
| `storm` | `scale=2` | `webgl2` | 18.48 | 23.00 | 32.00 | 2 | 88 | 273,601 |
| `boat-closeup` | `scale=2` | `webgl2` | 16.99 | 21.00 | 55.00 | 2 | 62 | 254,395 |
| `bellwatch-dusk` | DRS on | `webgl2` | 17.59 | 26.00 | 58.00 | **1** | 78 | 307,025 |
| `lastwatch-dusk` | DRS on | `webgl2` | 17.15 | 20.00 | 57.00 | **1** | 79 | 298,567 |
| `sunken-dusk` | DRS on | `webgl2` | 16.76 | 19.00 | 45.00 | **1.5** | 72 | 241,879 |
| `storm` | DRS on | `webgl2` | 16.76 | 18.00 | 27.00 | **1.5** | 68 | 271,959 |

## Look-dev Verification & Minor Observations

`pnpm lookdev:snap` passed with `errors: []` and matching visuals across WebGPU and WebGL2:
- `393×852@2` WebGPU and WebGL2 (`bellwatch-dusk`, `millhaven-day`, `lastwatch-dusk`, `sunken-dusk`, `bell-marsh`, `cove-dusk`, `storm`, `boat-closeup`)
- `1920×1080@1` WebGPU (same 8 presets)

Non-failure visual / harness notes observed during inspection:
- `lastwatch-dusk` (`393×852`) and `cove-dusk` (`393×852` and `1920×1080`) show both the sun disc and a second/moon disc edge clipped behind the upper-left cliff.
- `cove-dusk` (`1920×1080`) shows a thin bright gap at the far-left cliff base.
- `millhaven-day` (`393×852`) shows a flat-cut dark cliff overhang slab on the far upper left.
- Playwright WebKit logged a CSP `style-src` refusal on an inline stylesheet plus `404` responses when `POST /__perf` hit `vite preview` (which has no `/__perf` handler); neither prevented rendering.
- In the first simulator run, `simctl io booted screenshot` briefly caught a springboard/boot-progress frame on `sunken-dusk` while the page still reported `16.67 ms`; the second run captured `sunken-dusk` cleanly at `dpr=1.5`.

## Not Reproduced / Not Run Here

- **Physical iPhone Safari (WebGPU vs WebGL2, `scripts/phone-timing.mjs`):** Not run because the owner has not confirmed the phone is unlocked. Run one tab per backend (`--params "scale=2"` and `--params "scale=2&renderer=webgl"`) once unlocked to compare WebGPU tail latency against WebGL2 on device hardware.
- **Installed-PWA mode on iOS:** Not run here (requires the physical iPhone).
- **Blank refresh, texture instability, and black flashes on physical iOS hardware:** Could not be reproduced in Chromium Metal, Playwright WebKit, or the iPhone 17 Simulator. If these still appear on the real phone, capture whether the backend is `webgpu` or `webgl2` and whether DRS stepped DPR down (`data-perf` / `?debug`) when the glitch occurs.
