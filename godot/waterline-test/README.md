# WaterLine Godot test scene

An evaluation scene, not the game. It shows Bellwatch on its stilts and the steam
trawler at dusk in Godot 4.8, exported for the web with the Compatibility (WebGL 2)
renderer and no threads, so it runs in iPhone Safari without cross-origin isolation.
It exists to compare Godot with the current Three.js bay before deciding on a port.

## What is in it

- **Water:** Gerstner swell shared by the GPU and the CPU (`shaders/waves.gdshaderinc`,
  `scripts/waves.gd`), dusk sky reflection, green tidal shelves under Bellwatch, crest
  foam, foam rings around the piles, and a ribbon wake behind the boat.
- **Trawler:** follows a slow loop, floats on five wave samples, leans into turns, with
  chimney smoke, bow spray, a mast lamp and a lit wheelhouse.
- **Bellwatch:** platforms on leaning piles, cottages with lit windows, the bell tower
  with its lantern, lamps whose light breaks up on the water, chimney smoke.
- **Bay:** a basalt rim with a saddle where the sun sets, two waterfalls, pines, and
  Millhaven's lit shore across the water.
- **Overlay:** time to first frame, frame time p50/p95, 3D render scale, draw calls.
  The 3D scale adapts to hold frame time; the same numbers are in `window.wlStats`.

Drag to orbit, pinch or scroll to zoom.

## Stand-ins and where real models go

The repo has no GLB models or textures yet, so the trawler and Bellwatch are built in
code (`scripts/trawler.gd`, `scripts/bellwatch.gd`) and say so in the overlay. A real
model replaces its stand-in when the file exists:

| Model | Path | Orientation |
| --- | --- | --- |
| Trawler | `assets/models/trawler.glb` | bow toward -Z, waterline at y = 0, metres |
| Bellwatch | `assets/models/bellwatch.glb` | as placed in the bay, deck at y = 1.35, metres |

Lights, smoke, foam and the wake stay in code, so they keep working with real models.

## Build

`.github/workflows/godot-test-scene.yml` downloads Godot from the official release,
checks it against the release's SHA-512 sums, smoke-runs the scene, exports `Web`,
measures the files and renders pictures natively and in Chromium and WebKit.

`.github/workflows/godot-web-engine.yml` builds a smaller web engine from the 4.8
release source with Emscripten 6.0.12: `tools/web_size.py` (read as `custom.py`:
`optimize=size_extra`, full LTO, physics, navigation, XR, networking and unused codecs
off) and `tools/waterline.gdbuild` (unused 2D, 3D and GUI node classes stripped). The
scene workflow exports with it when its cache holds it.

## Download size (Dec 20, 2026)

| Build | `.wasm` raw | Whole download, brotli |
| --- | ---: | ---: |
| Stock 4.8 web template | 30.5 MiB | 6.83 MB |
| Size options only | 15.6 MiB | 3.88 MB |
| Size options and class profile | 14.7 MiB | 3.68 MB |
| Three.js bay today (`apps/web`, gzip) | n/a | about 0.33 MB |

The bar for a port was about 3 MB compressed, so the bay stays on Three.js. The slim
`.wasm` fits Cloudflare's 25 MiB per-file limit; the stock one does not. Frame times
from CI are software rendering (llvmpipe, SwiftShader) and say nothing about a phone.

## Native iPhone later

The project carries an `iOS` export preset with a placeholder bundle id. Building it
needs a Mac with Xcode and a free Apple ID: Xcode signs the app for one device, and it
has to be reinstalled every 7 days. No paid developer account is planned.
