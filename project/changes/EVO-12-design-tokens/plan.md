# EVO-12 plan: design tokens, `ui/` cleanup, UI contract

One PR on a branch from `main` (`feat/EVO-12-design-tokens`). Web only: no Rust or scanner change. Every step ends with the web checks (`cd web && npm run typecheck && npm test && npm run build`). Steps that change what renders also run the existing `cd e2e && npm test` while it exists (EVO-17 replaces Playwright; no new Playwright specs are added here).

Guides were retrieved with `npx -y modern-web-guidance@latest retrieve <id>` (2026-11-29). Each step names the guides that shape it.

## Steps

1. [x] **Contract and contrast tests first, expected to fail** (new `web/src/__tests__/uiContract.test.ts`, `web/src/__tests__/tokenContrast.test.ts`)
   - The contract test walks `web/src` with `node:fs` and fails on raw hex, `rgb(`, palette classes, `-[var(--`, `.5` steps, `[Npx]` spacing, radii and font sizes, and `shadow-*` outside `components/ui/`. It has a small allow-list.
   - The contrast test parses the `light-dark()` pairs in `index.css` and checks the pairs listed in the spec.
   - Mark both `it.todo` or `skip` until step 5, so every step stays green; print the current counts.
   - Guides: `css` (no nontrivial inline values), `color` (4.5:1 text, 3:1 non-text and control borders), `accessibility`.
   - Verify: the counts printed match the spec table (809 / 176 / 28 / 13 / 12 / 3).
2. [x] **Tokens** (`web/src/index.css`, `web/index.html`, `web/public/manifest.webmanifest`)
   - Add the semantic tokens with the spec's values beside the old `--wp-*` ones. Point the old names at the new ones (`--wp-muted: var(--text-muted)`), so the whole app switches palette in one place.
   - Add `@theme inline` mappings to `--color-*`, `--radius-*`, `--text-*`, plus `--shadow-overlay` and `--bg-backdrop`.
   - In `@layer base`: `accent-color`, `scrollbar-color`, `::selection`. Change the iOS input rule to `1rem` without `!important`. Update the `theme-color` metas and manifest colors.
   - Rebuild compact density with on-grid tokens (`--row-py`, `--control-min-h`) under `:root[data-density="compact"]` (question 3).
   - Guides: `css` (two token tiers, keep existing naming conventions), `dark-mode` (`color-scheme`, `light-dark()`, `accent-color`, `scrollbar-color`), `browser-ui-theming`, `color`, `design-token-reactivity` (density by selectors, not style queries), `typography`, `respect-os-text-scale` (rem, no root font-size override).
   - Verify: web checks; the e2e suite passes on the new palette.
3. [x] **Theme and Settings** (`web/index.html`, `web/src/lib/theme.ts`, `web/src/features/settings/appearance/*`, `web/src/components/CommandPalette.tsx`)
   - For "system", leave `data-theme` unset so `color-scheme` stays `light dark`. Explicit light or dark still sets it before paint.
   - Remove the accent picker and its swatch CSS (question 2), and keep the stored key harmless: ignore it if it's still in `localStorage`.
   - Rename the palette labels to "Warm Paper Light" / "Monochrome Dark".
   - Guides: `dark-mode-toggle` (base `light dark`, set only overrides, no FOUC, don't clear storage on OS change).
   - Verify: web checks; update `__tests__/filesMobile.test.tsx` and any appearance test; update the `e2e` `unit-10` appearance case (no swatches) and run it.
4. [x] **Codemod** (new `web/scripts/tokens-codemod.mjs`, all `web/src/**/*.tsx`)
   - Rewrite every exact `-[var(--wp-x)]` to its utility (`text-muted`, `bg-surface`, `border-hairline`, …). Print leftovers and fix them by hand.
   - Fix `--wp-paper` (2 uses) to `bg-canvas`. Replace `bg-black/35` with `bg-backdrop` and `text-white` with `text-accent-ink`.
   - Delete the `--wp-*` aliases from `index.css`.
   - Guides: `css` (one source of truth for tokens).
   - Verify: `grep -rn -- '--wp-' web/src` finds nothing; web checks; e2e.
5. [x] **Flat surfaces, grid, radii, type** (`index.css`, `components/ui/PaperSheet.tsx`, `Button.tsx`, the flagged feature files)
   - `.paper-sheet` keeps its hairline and loses the shadow and highlight. Only top-layer UI uses `--shadow-overlay`. Remove the `Card` alias.
   - Flatten the nested cards (`ProjectReports`, `TimelineCard`, `VersionList`, `VersionPanel`, `TagsNotesCards`) into hairline-divided rows.
   - Codemod pass 2: `.5` steps and `[Npx]` spacing to the nearest 4px step; `rounded-[Npx]` to `sm`/`md`/`lg`/`full` (no named `rounded-*` exists today); `text-[11px]` to `text-2xs`. Review the printed list.
   - Turn on the two tests from step 1.
   - Guides: `content-first-noise-reduction` (less chrome, secondary UI in popovers and drawers), `color` (borders carry boundaries, not shadows, so Forced Colors still works), `typography` (rem sizes, `min-h` instead of fixed heights).
   - Verify: both tests pass; the nested-card script from the spec reports 0; web checks; e2e.
6. [x] **`ui/` wrappers** (`components/ui/Button.tsx`, `Input.tsx`, `Badge.tsx`, `Dialog.tsx`, `Sheet.tsx`, `Popover.tsx`, `Tooltip.tsx`, `Toast.tsx`)
   - `Button` and `Input` render Base UI `button` and `input` (both exported by `@base-ui/react` 1.9.0). `Textarea` stays native with the same token styles. Keep their props, so call sites don't change.
   - `Button` and `Badge` use `min-h-*`. Every control keeps hover, active and `focus-visible` states.
   - Dialog, Sheet and Popover enter and exit with `@starting-style` and a separate `transition-behavior: allow-discrete` on Base UI's open/closed data attributes. Each has a visible close button. The tooltip and popover use Base UI's collision handling (no CSS anchor positioning, so no Safari fallback is needed).
   - The toast container becomes `role="region" aria-label="Notifications"` with a close button that doesn't steal focus.
   - Guides: `dialog`, `light-dismiss-a-dialog` (visible close, accessible name), `animate-to-from-top-layer`, `position-aware-tooltips`, `viewport-aware-dropdowns` (considered; Base UI already flips at viewport edges), `persistent-toast-notifications`, `natural-interactions` (hover, press and focus feedback; every action reachable by keyboard), `icons` (icon-only buttons need `aria-label`), `accessibility`.
   - Verify: web checks (component tests for `Button`, `Input`, `Dialog` still pass); e2e.
7. [x] **Motion** (`index.css`, components that use the animation classes)
   - Remove the global `*` reduced-motion rule. Each animation class nests its own `@media (prefers-reduced-motion: reduce)` that drops movement and scaling but keeps color and opacity fades.
   - Guides: `motion`.
   - Verify: web checks; a Vitest check that the global `*` rule is gone; reduced motion is part of the manual checklist.
8. [ ] **Manual visual checklist** (no files; result goes in the PR body). Owner, before merge: needs a real iPhone.
   - Open Today, Jobs, Triage, a job detail and Settings in light and dark, on desktop and on a real iPhone (installed PWA).
   - Check: canvas and surfaces match the token table; no nested bordered cards; no heavy shadows; one primary CTA per view; text doesn't clip with iOS Larger Text / 200% browser zoom; reduced motion removes movement; `theme-color` matches the canvas in the iOS status bar.
   - Optionally attach hand-taken screenshots (nothing committed).
   - Guides: `dark-mode`, `respect-os-text-scale`, `browser-ui-theming`, `motion`.
   - Verify: every item ticked in the PR body.
9. [x] **Contract in `AGENTS.md`, docs** (`AGENTS.md`, `docs/architecture.md`)
   - Append "UI design contract": semantic tokens only from `index.css` via Tailwind utilities; interactive primitives only from `components/ui/` on Base UI; 4/8px grid, 3 radii, at most 3 font sizes per view; no nested bordered cards; one primary CTA per viewport; shadows only on top-layer UI; `aria-label` on icon-only controls; walk the manual light/dark × desktop/iPhone checklist for visual changes; web tickets start with `modern-web-guidance`.
   - Append "Browser policy": Baseline Newly Available allowed when feature-detected and degrading gracefully; no polyfills; must work on current iOS Safari (PWA).
   - Add one line on the token layer and the contract test to `docs/architecture.md`.
   - Verify: both sections are present; PII scan of tracked and untracked files is clean.
10. [x] **PR** (#61)
    - Commit with the noreply identity. The PR body ends with `### Modern Web Guidance`, listing every guide named above with what it changed, and includes the manual checklist result. Do not merge without the owner.

## Verification (report exact output)

- Rust (not touched; run only if CI asks): `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`
- Web: `cd web && npm run typecheck && npm test && npm run build`
- Scanner: not touched (`cd scanner && npm test` only if CI asks)
- E2E: existing `cd e2e && npm test` only while it exists (needs `web` built; ports 18100+); EVO-17 replaces it
- Manual: the step 8 checklist (desktop + real iPhone, light and dark)
