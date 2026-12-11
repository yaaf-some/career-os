# WaterLine World (`apps/web/src/app/world/`)

## Job
Lazy-loaded `/` living-sea interface connecting nine navigable places (Sky, Port, Shore, Surface, Out at sea, Horizon, Shallows, Deep, Seabed) directly to live API state.

## Read Scope
- `docs/design/waterline-spec.md` (place behaviors, coordinates, clock palettes, voice)
- `docs/ui-contract.md` (full-bleed phone viewport, GPU motion, touch & a11y rules)

## Invariants
- **Full-bleed mobile viewport:** Portrait/phone stages fill 100% of screen width edge-to-edge (no letterboxing); HUD and cards stay within safe-area insets.
- **60/120fps WebKit GPU path:** Zero `<feGaussianBlur>` filters and zero CSS `filter: blur()` in animated scene layers (use soft SVG gradients instead); pause/hide non-adjacent offscreen panels; avoid oversized layer `will-change` or per-frame SVG attribute churn.
- **Interruptible real-time motion:** Use elapsed-time (`dt`) physics / `motion` `LazyMotion` springs (`>=` Wave 3); jump cleanly under `prefers-reduced-motion`.
- **No invented data:** Every count, card, stone, weight, bottle, and tide bar comes from `world.ts` pure projections of API responses.

## Write Scope
- World scene components, `world.css`, `world.ts` pure logic, `camera.ts` / motion hooks, and `Logbooks.tsx` / `Chart.tsx`. Keep lazy-loaded strictly behind `router.tsx` `lazy()`.

## Verification Gate
```sh
cd apps/web && npm test && npm run build && npm run e2e
```
