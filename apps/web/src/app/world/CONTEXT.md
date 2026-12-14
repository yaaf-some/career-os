# WaterLine World (`apps/web/src/app/world/`)

## Job
Lazy-loaded `/` living-sea interface connecting nine navigable places (Sky, Port, Shore, Surface, Out at sea, Horizon, Shallows, Deep, Seabed) directly to live API state.

## Read Scope
- `docs/design/waterline-spec.md` (place behaviors, coordinates, clock palettes, voice)
- `docs/ui-contract.md` (full-bleed phone viewport, GPU motion, touch & a11y rules)

## Invariants
- **Full-bleed mobile viewport:** `computeViewport` maps `.w-stage` to 100% of screen width/height edge-to-edge (no letterboxing), scales SVGs cleanly with expanded `svgBox` bleed, lays out HTML cards in a crisp 1:1 `<= 440px` column within safe-area insets, and syncs `<meta name="theme-color">`.
- **60/120fps WebKit GPU path:** Zero `<feGaussianBlur>` filters, zero CSS `filter: blur()`, and zero oversized `1950px` layers (`world-perf.test.ts`); `visiblePlaces` marks offscreen panels `data-idle` to pause animations; diver lamp updates use GPU `transform` only.
- **Nothing re-renders mid-glide:** `World.tsx` owns `data-idle` through the DOM (`paintIdle`), never a React prop: a glide wakes every panel it can pass before its first frame, and far panels rest again only once it lands. `here` (place name, `inert`, theme colour) commits only when the camera has landed (no target, no finger down); the minute clock and other deferred work wait for that too (`whenStill`). The e2e "glides with no panel or place-name change until it lands" guards this for a key and a swipe.
- **Interruptible real-time motion:** Elapsed-time (`dt`) critically-damped springs paired with `motion/react` `LazyMotion` (`domAnimation` strict) + `MotionValue` strictly inside lazy `apps/web/src/app/world/` (`0 KB` added to first-load JS). A sign tap and a released swipe glide on the same `TRAVEL` springs (`x` 36/11.8, `y` 22/9.2, about 1.6 s and 2 s): every leg eases in over a 350 ms `softStart` ramp (stiffness, and damping by its square root), and a swipe seeds it with the finger's speed, capped by `seedSpeed` so it never overshoots. The camera names its destination to listeners before the first frame moves. Jumps cleanly under `prefers-reduced-motion`.
- **One world, one boat:** Sky and sea gradients are in world coordinates (`Defs` in `art.tsx`; the Sky passes `oy={-H}`), so no place paints a colour of its own at an edge. The row shares one waterline (`WATER`); the Port keeps `PORT_WATER` until the town is redrawn. Your boat is drawn once by `World.tsx` (`Boat.tsx`, moved with `boatPose`) and never inside a place; there is one sun, over the Surface.
- **The light follows the sun:** `light.ts` turns the sun's height (`sunAt` over the place from `GET /api/place`, else `sunFromClock`) into the `--w-*` tokens set inline on `.world`; a chosen light (day, dawn, dusk, night) is its palette exactly. The four palettes live in `light.ts` and must stay in step with the fallbacks in `world.css`. Navigation hints are `.w-board` signboards (`HINTS` in `World.tsx`), never text arrows.
- **No invented data:** Every count, card, stone, weight, bottle, and tide bar comes from `scene.ts` pure projections of API responses.

## Write Scope
- World scene components (`Port`, `Shore`, `Surface`, `Sea`, `Horizon`, `Sky`, `Shallows`, `Deep`, `Seabed`), `art.tsx`, `world.css`, `scene.ts` pure logic, `camera.ts` physics, `World.tsx`, `Logbooks.tsx`, and `Chart.tsx`. Keep strictly lazy-loaded behind `router.tsx` `lazy()`.

## Verification Gate
```sh
pnpm --filter @career-os/web test
pnpm --filter @career-os/web build
pnpm --filter @career-os/web e2e
```
