# EVO-22 plan: contact-sheet world and the shared game

Two PRs from `main` after EVO-21 merges: `feat/EVO-22a-world`, then `feat/EVO-22b-game`. Each step ends with its surface's checks. Start with `npx -y modern-web-guidance@latest search "design tokens dark mode fonts"` and retrieve `css`, `color`, `dark-mode`, `typography`, `motion`, `accessibility`.

## PR A: World

1. [ ] **Contrast and contract tests first** (`web/src/__tests__/tokenContrast.test.ts`, `uiContract.test.ts`)
   - Add the new token pairs and the tinted pairs (each `*-soft` on surface and canvas, and the alert tint with accent text). Add a pencil-usage rule with an allow-list.
   - Verify: the tests fail on the current tokens in exactly the expected places (they're marked `todo` until step 2).
2. [ ] **Tokens** (`web/src/index.css`, `web/index.html`, `web/public/manifest.webmanifest`)
   - Add the new values and `--bg-film` / `--pencil` with their `@theme inline` mappings, and change `status-bad`.
   - Verify: web checks pass; the contrast test is green; a grep for the old terracotta hex values is empty.
3. [ ] **Fonts** (`web/package.json`, `web/src/main.tsx`, `index.css`)
   - Add `@fontsource/archivo` and `@fontsource/ibm-plex-mono`, pinned, Latin subsets only. Set `--font-sans` and `--font-mono`, retire `--font-serif` and the `font-serif-title` uses.
   - Verify: `npm audit` is clean; the build output lists the woff2 files; no CSP report on a local run (`e2e/run-local.sh`, check the console).
4. [ ] **Primitives** (`web/src/components/ui/PencilMark.tsx`, `FilmStrip.tsx`, `Stamp.tsx`, `ScoreRing.tsx`, `index.ts`, `__tests__/uiPrimitives.test.tsx`)
   - Verify: the tests cover accessible labels, the static rendering under reduced motion and `aria-hidden` on the marks.
5. [ ] **Contract and DESIGN.md** (`AGENTS.md`, `DESIGN.md`)
   - Rewrite rules 2 and 5 and add the pencil rule. Run `/impeccable document` and edit the result down to point at `index.css`.
   - Verify: `impeccable context` reports no `CONTEXT_STALE`; `DESIGN.md` has no hex values.
6. [ ] **Render pass**
   - `e2e/run-local.sh 18100` plus `e2e/seed.sh`. Use `impeccable shot` and the CDP script for each route in light and dark at 1440 and 390, and `impeccable detect` on the rendered routes.
   - Verify: no new findings compared with `critique.md`; fix the regressions.
7. [ ] **Checks and PR A**: web checks, the PII scan, and the PR with a library table (the fontsource packages) and Modern Web Guidance.

## PR B: Game

8. [ ] **Rules as pure functions, tests first** (`crates/api/src/routes/workspace/momentum.rs`, or a new `game.rs` beside it)
   - XP table, level thresholds and titles, run with a rest day and a pause, weekly progress, milestones.
   - Verify: `cargo test -p career-os-api game`.
9. [ ] **API** (`MomentumResponse.game`, OpenAPI, `npm run codegen` in `web/`)
   - Verify: `cargo test`; `UPDATE_FIXTURES=1` only if a fixture covers momentum.
10. [ ] **Web swap** (`features/today/GoalCard.tsx`, `today/time.ts`, `triage/QueueComplete.tsx`, `job/documents/DocumentsTab.tsx`, delete `ui/Confetti.tsx`)
    - Run of rolls, XP bar, level stamp, "developed" stamp. Remove the old streak logic.
    - Verify: `today.test.tsx` and `triageDeck.test.tsx` are updated; a reduced-motion test confirms celebrations are static.
11. [ ] **Docs** (`docs/glossary.md`, `project/evolution.md`, `project/STATE.md`)
12. [ ] **Checks and PR B**: Rust fmt, clippy and test; web typecheck, test and build; `cargo audit`; the render pass again for Today and Triage; the manual iPhone checklist for the owner.
