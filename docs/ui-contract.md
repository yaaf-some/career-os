# UI Design Contract

Every change under `web/` is held to this. The direction and rubric are in `docs/design/rebuild-goal.md` and `docs/design/handoff.md`; this is what the code must hold.

1. **Scope.** Components in `web/src/app/`; styles in `app.css` (its own reset first), every component rule under `.app` (the shell's root). No CSS framework.
2. **Colour lives in the stylesheet.** The base tokens and the `--c-*` palette are defined once in `app.css`. TypeScript never writes a colour; inline `style` may only reference a token with `var(--…)`.
3. **One accent, the owner's choice of twelve.** Cobalt, Ultraviolet, Emerald, Tangerine, Chartreuse, Sky, Red, Rose, Teal, Gold, Plum and Graphite. It is picked in You, kept on the device (`career-os-app-accent`) and applied as `data-accent` on `.app`. Each accent has a fill, the ink for text on it, a text tone for use on the ground, and a tint. `accents.test.ts` parses the stylesheet and holds every accent to 4.5:1 for button text on the fill, the text tone on the ground, and the ink on the tint; adding an accent without passing fails CI.
4. **Type.** One self-hosted display face for titles and large numerals (Rethink Sans, SIL Open Font License; the file and its licence are in `web/public/fonts/`), the system font for body. No font CDN. Sentence-case labels, plain words, no invented terms.
5. **Depth: flat at rest, alive on touch.** No cast shadows and no frosted glass. Pressable things sit on a 4px edge (the accent's deep shade under the primary button, light grey under the rest), sink onto it when pressed (about 60 ms) and spring back on release. Selected things rise. The edge is a shadow with no blur, never a blurred one.
6. **Motion.** Springs are `linear()` curves; repeated actions stay near-instant. `prefers-reduced-motion` turns every movement into an instant state change, written per rule.
7. **Touch and focus.** Targets are at least 44 px, spacing is on the 4px scale, the focus ring is 3px and in the ink colour, and nothing overflows horizontally.
8. **Sheets** are the native `<dialog>`: one at a time, closed by Close, Escape, a tap outside (`closedby` has not shipped in Safari, so the click is handled in code) or a downward drag on the grabber; focus lands on the title; the page behind does not scroll.
9. **Verification.** `npm test` (the suites in `web/src/__tests__/`, including `no-html-sinks.test.ts`, which keeps HTML and script sinks out); `npm run e2e` in `web/`, the Playwright suite (WebKit at iPhone 15 Pro and Pro Max sizes, Chromium at Pixel 7 and desktop Chrome) (`web/e2e/`: the decide flow, keyboard use, axe on WCAG 2.2 A and AA, overflow and 44 px targets; CI runs it as `e2e`); screenshots are still taken with the prototype checks in `docs/design/prototype/checks/`; Hallmark `sloplint` on `app.css` with 0 FAIL and 0 REFLEX.

## Browser Policy

- Baseline **Newly Available** features are allowed when they are feature-detected (`@supports`, `CSS.supports`, `'x' in window`) and degrade gracefully.
- No polyfills.
- Everything must work on **current iOS Safari**, including the installed PWA.
