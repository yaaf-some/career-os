# ADR-048: Living Stylized 3D Bay Replaces Sliced 2D Frame Cutouts

- **Status:** accepted 2026-12-16; amends `ADR-044` and `docs/design/art-style.md` (`docs/design/waterline-grill.md`, rounds 13–14); **amended 2026-12-16 by `ADR-049`**
- **Builds on:** `ADR-044`, `docs/design/art-style.md`, `docs/design/redesign-plan.md`

## Context
In W2 (`#447`) and W3 (`#448`), `boatScene.ts` rendered five flat raster planes (`sky`, `sea`, `far`, `below`, `boat`) sliced from one AI-painted 4:3 study (`boat-night-*.webp`). Even with a bobbing boat and lantern flicker shaders, baked clouds, static waves, and an immobile creature painted into `below.webp` read like animated paper cutouts on a still picture rather than a living game world, while requiring per-place 2D painted frame gates (`W4f`–`W6f`).

Because `three/webgpu` + `three/tsl` is already loaded lazily for the scene (`~222 KB` of the `420 KB` lazy budget), we can render an authentic, cohesive stylized 3D world natively in `three.js` drawing inspiration from *Dredge*, *Sid Meier's Pirates!*, and *Creatures of the Deep*.

## Decision
1. **Pure procedural sculpted 3D + TSL shaders:** Retire sliced 2D frame cutouts (`boat-night-*.webp`) and the painted frame blockers (`W4f` `#502`, `W5f` `#503`, `W6f` `#504`). Build the entire continuous bay procedurally in `three/webgpu` (`WebGPURenderer` with `WebGL 2` fallback, TSL node materials) using lofted/lathed/extruded geometry and spline-animated creatures—keeping assets crisp at any DPR with zero external `.glb` or CDN dependencies.
2. **Zoomed-out ~28° 3/4 portrait camera & underwater dive:** Frame the world from an elevated ~28° tilted 3/4 view tuned for narrow iPhone viewports (sky, sun/moon, horizon, and Harbour silhouette across the upper band; whole wooden trawler, V-wake foam, spaced buoys, and translucent underwater life clearly visible below). Transition smoothly underwater when diving to **Below / Seabed** (pure-opacity crossfade under `prefers-reduced-motion: reduce`).
3. **Dredge-style visual craft:** Multi-part curved wooden hull, deckhouse cabin, rigged mast, and swinging lantern casting warm light pools (`amber` default / `tallow` / `hearth` / `copper`), beveled rocky Harbour cliffs/docks/boathouse/lighthouse with a rotating volumetric beam, and a `>= 48×48` TSL Gerstner wave ocean with Beer-Lambert depth absorption, hull/shoreline contact foam rings, specular glints, exponential distance fog, and fine paper grain (no bloom or gloss).
4. **Split-screen mobile controls & brisk buoyant physics:** Bottom 1/3 acts as a smart invisible floating joystick steering the boat across one continuous bay (wave pitch/roll, turn banking, expanding wake foam, 0.8–1.8s bay crossings); upper 2/3 allows bounded 3D camera orbit/tilt; `Chart` (`places="four"`) and `<nav aria-label="Places">` stay 1-tap accessible controls.
5. **Diegetic markers & *Dredge* timing-ring catch:** Replace the bottom `.wl-water` card shelf with spaced 3D bobbing buoys + projected `>= 44×44` `<button>` micro-tags and circling translucent fish schools; tapping a buoy casts a 3D line into a non-punishing ~1.5s *Dredge* timing ring (misses reset cleanly; Reduce Motion/keyboard keep direct 1-tap catch) opening `WetNote` → unified `Logbook`.
6. **Solar progression, weather, abyssal leviathan & cozy restraint:** Progress continuously from clear daytime reefs/shoals into misty lantern-lit night (`usePlace` + `W7` swell); an articulated 3D leviathan patrols slowly deep below (faint by day, curving calmly past reefs at night/Below and rising slightly with overdue swell, never hostile). Keep strict restraint (no boat damage, fuel, stamina, currency, or tackle gates) with subtle cozy boat/Harbour visual milestones unlocked purely from applications sent.

## Consequences
- `W3b` (`#526`) upgrades `apps/web/src/app/world/Stage.tsx` and `stage/` onto this continuous 3D bay without losing W3's unified `Logbook`, `WetNote`, `Chart`, 4 warm lamp colours, or Reduce Motion crossfade.
- `W4` (`#449`), `W5` (`#450`), and `W6` (`#451`) are no longer blocked on AI Studio raster frames (`needs-info` removed); each builds directly into the shared 3D bay once `W3b` (`#526`) lands.
- The lightweight poster image stays only as an instant first-paint fallback and non-GPU poster.
