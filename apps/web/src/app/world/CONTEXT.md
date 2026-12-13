# WaterLine World (`apps/web/src/app/world/`)

## Job
Lazy-loaded `/` living-sea interface connecting nine navigable places (Sky, Port, Shore, Surface, Out at sea, Horizon, Shallows, Deep, Seabed) directly to live API state.

## Read Scope
- `docs/design/waterline-spec.md` (place behaviors, coordinates, clock palettes, voice)
- `docs/ui-contract.md` (full-bleed phone viewport, GPU motion, touch & a11y rules)

## Invariants
- **Full-bleed mobile viewport:** `computeViewport` maps `.w-stage` to 100% of screen width/height edge-to-edge (no letterboxing), scales SVGs cleanly with expanded `svgBox` bleed, lays out HTML cards in a crisp 1:1 `<= 440px` column within safe-area insets, and syncs `<meta name="theme-color">`.
- **60/120fps WebKit GPU path:** Zero `<feGaussianBlur>` filters, zero CSS `filter: blur()`, and zero oversized `1950px` layers (`world-perf.test.ts`); `visiblePlaces` marks offscreen panels `data-idle` to pause animations; diver lamp updates use GPU `transform` only.
- **Interruptible real-time motion:** Elapsed-time (`dt`) critically-damped springs (`stiffness: 240, damping: 30`) paired with `motion/react` `LazyMotion` (`domAnimation` strict) + `MotionValue` strictly inside lazy `apps/web/src/app/world/` (`0 KB` added to first-load JS); jumps cleanly under `prefers-reduced-motion`.
- **No invented data:** Every count, card, stone, weight, bottle, and tide bar comes from `scene.ts` pure projections of API responses.

## Write Scope
- World scene components (`Port`, `Shore`, `Surface`, `Sea`, `Horizon`, `Sky`, `Shallows`, `Deep`, `Seabed`), `art.tsx`, `world.css`, `scene.ts` pure logic, `camera.ts` physics, `World.tsx`, `Logbooks.tsx`, and `Chart.tsx`. Keep strictly lazy-loaded behind `router.tsx` `lazy()`.

## Verification Gate
```sh
pnpm --filter @career-os/web test
pnpm --filter @career-os/web build
pnpm --filter @career-os/web e2e
```
