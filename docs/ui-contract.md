# UI Design Contract

Every change under `web/` is held to this. The direction and rubric are in `docs/design/rebuild-goal.md` and `docs/design/handoff.md`; this is what the code must hold.

1. **Scope.** Components in `web/src/app/`; styles in `app.css` (its own reset first), every component rule under `.app` (the shell's root). No CSS framework.
2. **Colour lives in the stylesheet.** The water's tokens (air, shallow, mid, reef, deep, abyss, floor; foam, tide, sand) are defined once in `app.css`. TypeScript never writes a colour; inline `style` may only reference a token with `var(--…)`.
3. **One warm colour, the tide (ADR-029).** The app is one body of water: the tide report sits in the pale air at the top, the owner's match floor is the surface, and everything under it darkens as the screen scrolls down. The tide (amber) is the only warm colour: the line, the one act a screen invites, and what someone sent back; replies on the shore are sand. There is no colour picker (retired 2026-12-11). `palette.test.ts` parses the stylesheet and holds every text pair to 4.5:1; changing a token so a pair fails breaks CI.
4. **Type.** Two self-hosted faces, both SIL Open Font License, with their licences in `web/public/fonts/`: the gauge face, Barlow Semi Condensed, for titles, zone names, scores and buttons, read off one instrument; and Instrument Sans for body text. No font CDN. Sentence-case labels, plain words, no invented terms.
5. **Depth is the water, not shadows.** No cast shadows. Pressable things are pills with a 1.5px edge that shrink a little when pressed and spring back. The zone names stick to the top while their rows pass under them, on a blurred strip of the water's own colour; nothing else is frosted. The deep zone fades by mixing its text toward the soft foam, never by opacity, so it keeps its contrast.
6. **Motion.** Springs are `linear()` curves; repeated actions stay near-instant. `prefers-reduced-motion` turns every movement into an instant state change, written per rule.
7. **Touch and focus.** Targets are at least 44 px, spacing is on the 4px scale, the focus ring is 3px, in the tide under the water and in the ink in the air, and nothing overflows horizontally.
8. **Sheets** are the native `<dialog>`: one at a time, closed by Close, Escape, a tap outside (`closedby` has not shipped in Safari, so the click is handled in code) or a downward drag on the grabber; focus lands on the title; the page behind does not scroll.
9. **Verification.** `npm test` (the suites in `web/src/__tests__/`, including `no-html-sinks.test.ts`, which keeps HTML and script sinks out); `npm run e2e` in `web/`, the Playwright suite (WebKit at iPhone 15 Pro and Pro Max sizes, Chromium at Pixel 7 and desktop Chrome) (`web/e2e/`: the decide flow, keyboard use, axe on WCAG 2.2 A and AA, overflow and 44 px targets; CI runs it as `e2e`); screenshots are still taken with the prototype checks in `docs/design/prototype/checks/`; Hallmark `sloplint` on `app.css` with 0 FAIL and 0 REFLEX.

## Browser Policy

- Baseline **Newly Available** features are allowed when they are feature-detected (`@supports`, `CSS.supports`, `'x' in window`) and degrade gracefully.
- No polyfills.
- Everything must work on **current iOS Safari**, including the installed PWA.
