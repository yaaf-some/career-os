# UI Design Contract

On the Boat, Jobs (the Inventory, behind the Menu button) must remain reachable by keyboard, touch and screen reader, including during a cast, on the poster and under Reduce Motion. Show the complete eligible list in fishing order. Opening a job requires no sailing or timing. Auto-cast starts off.
Every change under `apps/web/` is held to this contract. Product & visual intent live in [`design/waterline-spec.md`](design/waterline-spec.md); when they diverge, this contract wins.

1. **Scope.** Components in `apps/web/src/app/`; styles in `app.css` (with its own reset first), every component rule under `.app`. No CSS framework. The lazy `/` world route lives in `apps/web/src/app/world/` with `world.css` scoped under `.app .world`.
2. **Colour lives in the stylesheet.** Base tokens and `--c-*` accents live in `app.css`; WaterLine `--w-*` palettes (`day`, `dawn`, `dusk`, `night` on `.world[data-time]`) live in `world.css`. TypeScript never writes literal colour values; SVG elements take colours from CSS classes, and inline `style` sets only tokens (`var(--...)`), positions, or motion properties.
3. **One accent, the owner's choice of twelve.** Saved on device (`career-os-app-accent`) and applied as `data-accent` on `.app`. `accents.test.ts` checks every accent at `>= 4.5:1` contrast (button ink on fill, text tone on ground, ink on tint). On the WaterLine's paper, accent text uses `--w-link` (the accent blended toward the paper's ink), because the paper is darker than the ground `--accent-text` is tuned for; the world e2e sweeps every accent over the wet note and logbook page by day and by night.
4. **Type.** An old book, set in serifs: self-hosted `IM Fell English` (`apps/web/public/fonts/`, roman and italic, OFL) for titles, labels and anything inked; `Iowan Old Style` (then Palatino, `ui-serif`, Georgia) for reading text and every numeral (the Fell face's old-style figures read as letters, so `unicode-range` leaves 0-9 to the next family). No sans anywhere, no external font CDN. Sentence-case labels, plain words.
5. **Depth: flat at rest, alive on touch.** Pressable controls sit on a crisp 4 px edge (`box-shadow` with zero blur), sink ~60 ms on active press, and spring back. No blurred cast shadows or translucent frosted-glass chrome over content.
6. **Motion & WebKit GPU Rules.** Springs use `linear()` curves in CSS or frame-rate-independent `motion/react` `LazyMotion` springs inside the lazy `/` chunk (`prefers-reduced-motion` always jumps/crossfades). Never animate SVG `<feGaussianBlur>` filters, CSS `filter: blur()`, layout geometry (`left`/`top`/`width`/`height`), or offscreen panels; promote/animate GPU transforms and opacity only.
7. **Full-Bleed Viewport, Touch & Focus.** Touch targets are `>= 44 px` at true 1:1 mobile scale, spacing follows the 4 px grid, focus rings are 3 px in `--ink`, and horizontal overflow (`scrollWidth - innerWidth`) is `0`. On phones/portrait viewports, the WaterLine stage fills **100% of viewport width edge-to-edge** (never letterboxed) with safe-area-aware sky/depth extensions.
8. **Sheets** use native `<dialog>` (one at a time, closed by Close, Escape, outside backdrop click fallback for Safari, or downward grabber drag; focus lands on the sheet title; background scroll locked).
9. **Verification.** `pnpm typecheck`, `pnpm test` (including `no-html-sinks.test.ts` and SVG no-blur checks), `pnpm build` (`scripts/budget.mjs`: first-load JS <= 160 KB gzip, CSS <= 10 KB gzip, lazy chunk <= 420 KB gzip), and `pnpm e2e` (WebKit at iPhone sizes including full-width and real-motion assertions, axe WCAG 2.2 AA, overflow, and 44 px target checks).

## Browser Policy

- Baseline **Newly Available** features allowed behind explicit feature detection (`@supports`, `CSS.supports`, `'x' in window`) with graceful degradation.
- No polyfills.
- Everything must work in current **iOS Safari** and installed **iOS PWA**.
