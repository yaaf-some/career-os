# WaterLine Taste-to-Tech Glossary

## Art Reference Shorthand (A / B / C Hybrid)

| Ref | Asset | What It Means in Game-Dev Terms |
| :--- | :--- | :--- |
| **A** | `docs/design/art-references/A-last-watch.png` | Dark columnar basalt cliffs, stark industrial harbour silhouettes, crisp warm lantern/window contrast against cold slate and night sky. |
| **B** | `docs/design/art-references/B-sunken-sun.png` | Luminous emerald/turquoise shallows, warm low-angle sun scatter, visible submerged rock slabs near shore. |
| **C** | `docs/design/art-references/C-bell-marsh.png` | Intimate sheltered cove geography, bell buoy framing, readable enclosed-bay scale and shoreline staging. |

## Plain-Language Cues -> Levers -> Files

| Owner Says... | Game-Dev Levers | Primary Files (`apps/web/src/app/world/`) |
| :--- | :--- | :--- |
| "Cliffs look flat / plastic / too low-poly" | Basalt column stepping, medium-poly subdivision, baked `aAo` crevice darkening, wet waterline sheen, sharper rock-to-moss mask | `stage/shaders/archipelago.ts`, `stage/shaders/stylizedMaterial.ts` |
| "Town / harbour feels empty or toy-like" | Waterfront piers/pilings, procedural street batches, silhouette height variety, independent MRT emissive windows | `stage/shaders/waterfront.ts`, `stage/shaders/archipelago.ts`, `stage/boatScene.ts` |
| "Water looks muddy / flat / too noisy" | Shallow/Deep/Abyss bathymetry bands, Blue-channel submerged-slab LUT, dual Voronoi ripple scale, Schlick Fresnel, glint softness, shore foam bands | `stage/shaders/oceanMaterial.ts`, `stage/shaders/oceanLuts.ts`, `stage/engine/sdf.ts` |
| "Lighting / mood feels washed out or flat" | Solar palette tokens, FBM cloud density/speed, height-aware sea mist (`fogNode`), PMREM IBL, lighthouse Fresnel cone, half-res MRT bloom + dread vignette | `light.ts`, `stage/shaders/skyAndBeams.ts`, `stage/shaders/renderPipeline.ts`, `stage/boatScene.ts` |
| "Boat feels stiff / floaty / disconnected" | 5-wave Gerstner steepness, `WorldTuning` (topSpeed/accel/drag/turnRate), 3-point wave slope tracking, wake persistence, shared-time spray/smoke batch | `stage/engine/boatController.ts`, `stage/engine/swells.ts`, `stage/engine/worldConfig.ts`, `stage/shaders/wakeSonarCompute.ts`, `stage/shaders/trawlerMesh.ts` |
| "Camera feels cramped / clips / loses view" | `computeCameraPose` cliff clearance, `camDistScale`, hull close-up pivot, horizon framing | `stage/bay.ts`, `Stage.tsx` |

## Lookdev & Debug Quick Reference

- **Live simulation + inspector:** `/?debug` (append `&renderer=webgl` for WebGL 2 parity check; `&msaa=0|2|4` for AA override).
- **Frozen lookdev presets:** `/?lookdev=<preset>&t=0` — `cove-night`, `cove-day`, `cove-dusk`, `harbour`, `storm`, `boat-closeup` (`&hud=1` to keep HUD).
- **Headless capture gate:** `pnpm lookdev:snap` (outputs `393×852` 2× PNGs + `manifest.json`).
