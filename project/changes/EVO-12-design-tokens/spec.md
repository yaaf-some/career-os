# EVO-12: Design tokens, `ui/` cleanup, UI contract (Track E, step 1)

**Status:** Approved (2026-11-29; owner accepted every proposed answer)
**Linear:** JOB-19 (EVO-12 in `project/evolution.md`)
**Source blueprint:** `docs/specs/03-ux-frontend-redesign.md` sections 1, 3, 4 and 6 (Prompt A); mockups `docs/specs/mockups/03`–`05`. Where they disagree, `project/evolution.md` wins.

## Problem

The web app already has a token layer, but it doesn't match the locked visual direction, and nothing enforces it:

1. **Wrong palette and names.** `web/src/index.css` defines warm `--wp-*` tokens (canvas `#fbf6ee`, dark "Warm Charcoal" `#171513`, terracotta in both schemes). The blueprint locks **Refined Warm Paper** light and **Linear Monochrome** dark (ice-blue accent), with semantic names (`--bg-canvas`, `--text-muted`, …).
2. **Tokens are used through long arbitrary values.** JSX has 809 `-[var(--wp-…)]` classes (`text-[var(--wp-muted)]` alone 218 times). Tailwind v4 can expose tokens as utilities (`text-muted`), but they aren't registered.
3. **Card soup and shadows.** `.paper-sheet` puts a shadow and a highlight on every card, and so does the secondary `Button`.
4. **Off-grid spacing.** `.5` steps (2px multiples) and `[Npx]` values break the 4/8px grid, there are 13 different corner radii, and compact density sets `--spacing: 0.22rem` (3.52px), which puts every step off the grid.
5. **Contrast gaps.** The blueprint's `#C85A32` is 4.23:1 on white and 3.99:1 on the canvas, under 4.5:1 for text and for white text on the button. Hairlines (`#E7E4DD` 1.27:1, `#262930` 1.22:1) are fine for dividers, but too faint (under 3:1) for input borders.
6. **No written contract and no browser policy** in `AGENTS.md`, so agents keep drifting.

### Measured (2026-11-29, `web/src`, non-test `.tsx`/`.ts`)

| Check | Count | How |
|---|---|---|
| Raw hex / `rgb()` in JSX, incl. 53 `style={{}}` | **0** | grep `#[0-9a-f]{3,8}`, `rgb(`. Hex remains in `index.html` `theme-color` and `manifest.webmanifest` |
| Tailwind palette colors | 3 | `bg-black/35` (Dialog, Sheet backdrops), `text-white` (OnboardingWizard) |
| Arbitrary token classes `-[var(--…)]` | 809 | grep |
| Undefined token `--wp-paper` | 2 | `AccessGate.tsx`, `OnboardingWizard.tsx` (canvas falls back to transparent) |
| Shadow utilities / files | 13 / 7 | grep `shadow*`, plus `.paper-sheet`/`.paper-floating` (67 uses) |
| Bordered cards / nested in another card | 105 / **≥5** | JSX tag-stack script; nesting across components isn't caught, so this is a lower bound |
| `.5` spacing steps / `[Npx]` spacing | 176 / 28 | grep |
| Distinct radii / arbitrary font sizes | 13 / 12 | `rounded-[Npx]`; `text-[11px]` ×10, `[10px]`, `[15px]` |

## Already covered (no work)

| Item | Where |
|---|---|
| Single token file with `light-dark()` and `color-scheme` switching | `web/src/index.css` |
| No raw hex in JSX | measured above |
| Base UI wrappers in `components/ui/` | `Dialog`, `Popover`, `Tooltip`, `Select`, `Sheet`, `Tabs`, `Switch` use `@base-ui/react` 1.9.0. No feature file imports Base UI directly |
| Theme preference (light/dark/system), pre-paint script, follows OS changes | `index.html`, `lib/theme.ts` |
| Reduced-motion handling, iOS input zoom guard, safe areas | `index.css` (reworked below) |

## Goals

- **Tokens:** blueprint names on `:root`, mapped in `@theme inline` to Tailwind `--color-*`, `--radius-*` and `--text-*` so utilities exist (`bg-canvas`, `text-muted`, `border-hairline`). `inline` keeps `light-dark()` and overrides cascading.
- **Palette** (light / dark):

| Token | Light | Dark |
|---|---|---|
| `--bg-canvas` | `#FAF8F5` | `#0F1012` |
| `--bg-surface` | `#FFFFFF` | `#16181C` |
| `--bg-raised` (hover, inset) | `#F3F0EA` | `#1D2025` |
| `--border-hairline` | `#E7E4DD` | `#262930` |
| `--border-control` (inputs, ≥3:1) | `#8F877B` | `#626873` |
| `--text-primary` / `--text-secondary` / `--text-muted` | `#1F1B16` / `#574F45` / `#6F675C` | `#E8E9EC` / `#B4B8C0` / `#8A8F98` |
| `--accent` (fills, rings, icons) | `#C85A32` | `#F0A585` |
| `--accent-strong` (accent text, primary button) / `--accent-ink` | `#B0492A` / `#FFFFFF` | `#F0A585` / `#0F1012` |

  **Phase 2 owner decision (2026-11-30):** the dark accent is a warm terracotta, not the blueprint's ice blue `#60A5FA`. Dark surfaces stay Linear Monochrome. After the first pass (`#E58F6C`), the owner asked to separate it from dark `--status-bad`, which was only 1.08:1 apart in brightness. The accent was lightened to a peach terracotta, `#F0A585`, and dark `--status-bad` moved from `#F47A72` to a deeper, cooler `#EC5F69`. They are now 1.63:1 apart in brightness and about 22° apart in hue. The accent is 8.11:1 or better on the dark canvas, surface, raised and sidebar fills (4.5:1 needed for text and links, 3:1 for focus rings and UI), and 9.45:1 under `--accent-ink`. Dark `--status-bad` is 4.98:1 or better on the same fills and at least 4.5:1 on its own soft fill. `tokenContrast.test.ts` checks these. Errors still keep their icon or wording and never rely on color alone.

  `--accent-soft` and the status `-soft` tokens are `color-mix(in oklab, <token> 12%, transparent)`. Status tokens are renamed `--status-good`/`-bad`/`-warn` with today's values. Stage (`--stage-*`) and monogram hue (`--hue-*`) tokens keep their names and values and are also mapped to `--color-*` utilities. **Fit tokens (`--fit-*`) are left alone** (4 arbitrary uses, allow-listed): EVO-11 changes the rubric parts.
- **Codemod:** a deterministic script turns `-[var(--wp-x)]` into the matching utility, then `--wp-*` is deleted. Fix `--wp-paper` → canvas.
- **Flat surfaces:** `.paper-sheet` keeps the 1px hairline and loses its shadow and highlight. One `--shadow-overlay` remains, for top-layer UI only (dialog, sheet, popover, toast, tooltip). Nested cards become sections split by hairline dividers. `Card` alias removed.
- **Grid:** integer spacing steps only (4px multiples), no `[Npx]` spacing. Radii: `--radius-sm` 4px, `--radius-md` 8px, `--radius-lg` 12px, plus `full` (no named `rounded-*` is used today, so the remap changes nothing; `xl`/`2xl`/`3xl` are banned). Type scale in `rem`: `2xs` 0.6875rem (keycaps, meta), `xs`, `sm` (body, 14px), `base`, `lg`, `2xl` (serif titles); at most 3 per view.
- **`ui/` wrappers:** `Button` and `Input` move onto Base UI `button` and `input`; `Textarea` stays a native element (1.9.0 has no textarea export). `Badge` stays a plain span (not interactive). Buttons and badges use `min-h-*` instead of fixed `h-*`. Backdrops use a `--bg-backdrop` token.
- **Browser UI:** `theme-color` metas and manifest colors use the new canvas values; `accent-color`, `scrollbar-color`, `::selection` come from tokens.
- **Theme:** the "system" preference leaves `data-theme` unset, so the root `color-scheme` stays `light dark`. Command palette labels say "Warm Paper Light" / "Monochrome Dark".
- **Motion:** remove the global `0.01ms` reduced-motion rule; each animation nests its own `prefers-reduced-motion` block that drops movement but keeps color fades. The iOS input rule uses `1rem`, not `16px !important`.
- **Enforcement:** a vitest `uiContract.test.ts` fails on raw hex, `rgb(`, palette color classes, `-[var(--`, `.5` spacing, `[Npx]` spacing/radius/font size, `rounded-xl`+, and `shadow-*` outside `components/ui/`. A second test parses `index.css` and checks contrast pairs (text ≥4.5:1, controls and `--accent` on surfaces ≥3:1) in both schemes.
- **Visual check is manual.** Playwright is being replaced (EVO-17: Rust API tests + Vitest/happy-dom + a few Lightpanda smoke tests; Lightpanda can't take screenshots), so there is no screenshot spec. The automated guard is the two Vitest tests above. Before merge, a short checklist is walked by hand: Today, Jobs, Triage, a job detail and Settings, in light and dark, on desktop and on a real iPhone (installed PWA).
- **`AGENTS.md`:** append the UI design contract (blueprint section 4, adjusted as above) and the browser policy: Baseline Newly Available allowed when feature-detected and degrading gracefully, no polyfills, must work on current iOS Safari (PWA).

## Non-Goals

- Triage split pane, swipe, J/K shortcuts, Undo toast (EVO-13); grouped table, drawer, `Menu` wrapper (EVO-14, the first real consumer; no menu exists today); Studio (EVO-15); CSP and Trusted Types (EVO-16).
- Moving `Toast` onto Base UI Toast. EVO-13 reworks it for Undo. Here it only gets a labelled `region` and token colors (`persistent-toast-notifications`).
- Replacing Base UI with native `<dialog>`/`popover`. The guides prefer native, but the blueprint forbids replacing `@base-ui/react`. Considered, not adopted. Animations still use `@starting-style` + `transition-behavior: allow-discrete` where Base UI exposes the state.
- Pixel-diff baselines, an ESLint setup, new dependencies, any Rust or scanner change.

## Owner questions

1. **Accent contrast:** `#C85A32` fails 4.5:1 for text. Split it into `--accent` (`#C85A32`, fills, focus rings, icons, 3:1 is enough) and `--accent-strong` (`#B0492A`, 5.17:1 on canvas) for accent text and the primary button? (Proposed: yes. Dark `#60A5FA` passes as is.) Superseded for dark by the phase 2 decision above: `#F0A585` for both tokens.
2. **Accent picker:** Settings offers five accents (terracotta, ocean, forest, plum, berry). Remove it? The locked palette has different light and dark accents, and each swatch doubles the contrast pairs to keep passing. (Proposed: remove it; the theme toggle stays.)
3. **Density:** keep "compact", rebuilt on the grid? Compact would redefine a few semantic tokens (`--row-py`, `--control-min-h`) with `:root[data-density="compact"]` selectors instead of scaling `--spacing` (`design-token-reactivity`, selector approach; no style queries needed). (Proposed: yes.)
4. **iOS check:** with no screenshot tooling, is a manual pass on a real iPhone (installed PWA, light and dark, the 5 pages) enough to cover the iOS Safari policy? (Proposed: yes; the checklist result goes in the PR body.)
5. **Screenshots in the PR:** attach a few hand-taken screenshots (desktop and iPhone, light and dark) to the PR, nothing committed and no pixel baselines? (Proposed: yes, optional but encouraged.)

## Design

- **`index.css` layout:** `:root` literal + semantic tokens (two tiers, per `css`) → `@theme inline` mapping → `[data-theme]` overrides only for explicit light or dark → `@layer base` (canvas, text, `accent-color`, `scrollbar-color`, `::selection`, iOS `1rem` rule) → `@layer components` (flat `.paper-sheet`, `.paper-floating` with `--shadow-overlay`, keycap, animations each with nested reduced-motion).
- **Codemod** (`web/scripts/tokens-codemod.mjs`, committed, kept for later tickets): a fixed map of `--wp-x` → utility suffix (e.g. `text-[var(--wp-muted)]` → `text-muted`, `divide-[var(--wp-hairline)]` → `divide-hairline`). It rewrites only exact matches and prints anything left over. A second pass maps `.5` steps and `rounded-[Npx]` to the nearest on-grid value and lists each change for review.
- **Nested cards:** each flagged spot (`ProjectReports`, `TimelineCard`, `VersionList`, `VersionPanel`, `TagsNotesCards`, plus any found in the manual check) keeps the outer sheet and turns inner boxes into `divide-y divide-hairline` rows or plain headings.
- **Contract test:** walks `web/src` with `node:fs` (no new dependency), with a short allow-list (`components/ui/` may use the overlay shadow; `Confetti` uses `var(--hue-n)` in `style`; the 4 `--fit-*` arbitrary classes until EVO-11).

## Acceptance Criteria

- [ ] `uiContract.test.ts` passes: zero raw hex, `rgb(`, palette classes, `-[var(--` (except the allow-listed `--fit-*`), `.5` steps, `[Npx]` spacing, radii and font sizes in `web/src` outside tests; `shadow-*` only in `components/ui/`.
- [ ] The contrast test passes for both schemes: text tokens ≥4.5:1 on canvas, surface and raised; `--border-control` and `--accent` ≥3:1 on surface; `--accent-ink` on `--accent-strong` ≥4.5:1.
- [ ] `index.css` has no `--wp-*` token; every blueprint token exists with the values above; `grep -rn -- '--wp-' web/src` finds nothing.
- [ ] `.paper-sheet` has no `box-shadow`; the nested-card script reports 0 nested cards.
- [ ] `Button` and `Input` render Base UI components; existing component tests still pass.
- [ ] With "system", `<html>` has no `data-theme` and switching the OS scheme repaints without reload. `theme-color` and manifest colors match `--bg-canvas`.
- [ ] The manual checklist (5 pages × light/dark × desktop and real iPhone) is done and recorded in the PR body: canvas is `#FAF8F5` / `#0F1012`, no nested cards, no clipped text at larger text sizes.
- [ ] `AGENTS.md` contains the UI design contract and the browser policy.
- [ ] The PR ends with a `### Modern Web Guidance` section listing the guides below.
- [ ] Full web checks pass (and the existing `cd e2e && npm test` while it still exists, until EVO-17 removes it); `CI Gate` is green.

## Changes made during implementation (2026-11-29)

- **Tests came after the token swap, not before.** All rules except nested cards passed once the codemod ran. A throwaway probe file confirmed that every rule catches its case.
- **Compact density** now changes only rows (`py-row`) and controls (`min-h-control`, `min-h-control-sm`), not the whole `--spacing` scale. That keeps it on the 4px grid.
- **Chips and pills (`rounded-full`) are not cards**, so the nested-card check ignores them. The 5 real nested cards became `divide-y divide-hairline` rows.
- **Half-steps were rounded up** to the next 4px step (`px-2.5` → `px-3`). Radii mapped ≤5px → `sm`, ≤10px → `md`, larger → `lg` (sheets lose their 20–22px corners).
- **Top-layer motion** uses Base UI's `data-starting-style`/`data-ending-style` (`.overlay-motion`, `.backdrop-motion`). These do the job of `@starting-style` plus `allow-discrete` for portalled popups.
- **Every dialog and sheet already had a visible close or Cancel**, so none was added. The toast now sits in a permanent `role="region" aria-label="Notifications"` with a dismiss button.
- **`theme-color`** follows the OS scheme through the `media` metas. If someone picks Dark in the app while the OS is light, the iOS status bar stays light. Accepted: fixing it would need hex values in TypeScript.
- **The `unit-10` e2e case** was updated for the removed picker. CI doesn't run e2e, and EVO-17 replaces it.
- **The iOS input rule** uses `max(1rem, 16px)`, not a plain `1rem`: it still grows with larger root text, and a smaller root size can't drop fields under 16px and trigger iOS zoom.

## Docs Impact

- `AGENTS.md`: new "UI design contract" and "Browser policy" sections (the only doc the blueprint asks for).
- `docs/architecture.md`: one line on the web token layer and the contract test.
- `project/STATE.md`: handoff after merge (EVO-13 and EVO-14 build on these tokens).
