# EVO-22 plan

The work ships as five stacked PRs, each from its own branch (`yaaf-some/evo-22-<n>`). Each PR runs the web checks before it opens:

```sh
cd web && npm run typecheck && npm test && npm run build
```

Web tickets start with `npx -y modern-web-guidance@latest search "<task>"`. The guides found on 2026-11-30 are `visual-effects`, `card`, `tabs`, `css-layout`, `swipe-to-remove`, `stack-drill-down` and `navigation-drawer`. Each PR body ends with a `### Modern Web Guidance` section.

The values marked *(mockup)* in spec.md are tuned after the owner reviews the mockup. Task 1.1 freezes them.

## PR 1: Contract, tokens, accent presets

- [x] 1.1 Freeze token values from the mockup review in `docs/design/visual-system.md`.
- [x] 1.2 `web/src/index.css`:
  - add `--bg-frame` and the tinted `--bg-canvas`
  - add the neutral surfaces
  - add the five `:root[data-accent=…]` presets, with Cobalt as the default on `:root`
  - add `--shadow-card`, `--shadow-canvas`, `--shadow-floating` and `--bg-glass`
  - set the radii to 6/10/16/22, set the new `--ease-spring`, and make `--fit-*` one accent ramp
  - register the utilities in `@theme inline` (`bg-frame`, `bg-glass`, `shadow-card`, `shadow-canvas`, `shadow-floating`, `rounded-xl`)
- [x] 1.3 `web/src/__tests__/tokenContrast.test.ts`:
  - parse every preset block and compute the frame and canvas as the `color-mix` result **in oklab** (the same space as the CSS)
  - assert the AA pairs in spec AC 2, per preset and per scheme
  - Verify: `npx vitest run tokenContrast`
- [x] 1.4 `web/src/__tests__/uiContract.test.ts`:
  - shadows: allow `shadow-card` only in `components/ui/` (Card, PaperSheet) and `shadow-canvas`/`shadow-floating` only in `components/ui/` and `AppShell.tsx`; still ban raw `shadow-sm/md/lg/[…]`
  - radii and weights: allow `rounded-xl`; ban `2xl` and above; allow `font-semibold`; ban `bold` and heavier
  - type: allow `text-base`
  - glass: allow `backdrop-blur*` and `.glass` only in `components/ui/` and `AppShell.tsx`
  - remove `deckOwned`, marking the deck stamp lines `// EVO-22 PR4` with a temporary allow that PR 4 deletes
  - add a failing-case test for each banned neighbour
  - Verify: `npx vitest run uiContract`
- [x] 1.5 `web/src/components/ui/PaperSheet.tsx`: becomes a Tier 2 card with `rounded-lg`, `border-hairline` and `shadow-card` on `bg-surface`. Export `Card` as an alias, and update `.paper-sheet`/`.paper-floating` in `index.css` to match.
- [x] 1.6 Accent picker:
  - `features/settings/appearance/prefs.ts`: add `ACCENT_KEY = 'career-os-accent'` and `saveAccent()`, which validates against the five presets
  - `AppearanceSection.tsx`: add swatch radios (`role="radiogroup"`, `aria-label`s)
  - `web/public/boot.js`: apply `data-accent` before paint, falling back to Cobalt
  - Test: add to `primitivesAndShell.test.tsx` or a new `appearance.test.tsx`
- [x] 1.7 `AGENTS.md` § UI Design Contract: rewrite it to the spec's contract changes. Points 1, 2, 4, 5 and 6 change; 3, 7, 8 and 9 stay.
- [x] 1.8 Full web checks (typecheck, 277 tests, build: pass). Manual walk pending with the owner (light/dark × presets, iPhone). Manual: walk the app in light and dark with each preset; nothing should be unreadable.

## PR 2: Shell, routes, words

- [x] 2.1 `routes/router.tsx`:
  - `/` → TodayView, `/saved` → JobsView (with `parseJobsSearch`), `/new` → New, `/profile` → Profile
  - redirects: `/today`, `/triage`, `/files`, `/tracker`, `/jobs` (no id) → `/saved`, and `/` with Jobs search params → `/saved`
  - update `useOpenJob` and the back-navigation target (`/saved`)
  - grep every `navigate({ to: '/'` and `<Link to="/"` in `web/src` (4 non-router hits on 2026-11-30, e.g. `CommandPalette.tsx:95`), plus Today deep links and saved views, and point each at its new home
  - Test: a new `routes.test.tsx` covers every redirect and checks that search params are kept
- [x] 2.2 Rename the folders with `git mv`: `features/triage` → `features/new`, and `features/files` → `features/profile`. Fix the imports and tests (`triageDeck.test.tsx` → `newDeck.test.tsx`, `filesMobile.test.tsx` → `profileMobile.test.tsx`).
- [x] 2.3 `components/AppShell.tsx`:
  - desktop: `bg-frame` sidebar (no `border-r`) with two groups and the New count badge; `main` in a `rounded-xl` canvas (`m-2`, `bg-canvas`, `shadow-canvas`, `border-hairline`), `max-w-6xl`
  - mobile: a minimal header (title and search); a floating glass dock with 4 tabs (`fixed`, `inset-x-3`, `bottom: calc(…+env(safe-area-inset-bottom))`, `rounded-full`) and a 52px `+` button; `main` gets bottom padding equal to the dock height plus the safe area
  - More opens a `Sheet` with Profile, Sources and Settings
  - Update `NavPath`
- [x] 2.4 Words. Update these files:
  - `CommandPalette.tsx` and `paletteTargets.ts` (Navigate entries)
  - `today/Charts.tsx` (stage labels; drop `found`)
  - `new/TriageCard.tsx` (`PARTS` labels: Role, Level, Company, Logistics)
  - `settings/rules/weights.tsx` (labels plus hints)
  - `StageBadge.tsx` and `Charts.tsx` (stage `saved` is labelled **Jobs**), the nav and page title **Saved**, plus any "Saved in triage" or "triage" copy

  Then add `uiCopy.test.ts`, which matches whole quoted label strings in `web/src` case-sensitively (not `__tests__`, not `api/types.ts`) against the banned labels in spec AC 5.
- [x] 2.5 `docs/architecture.md:144`: update the web home and screen list.
- [x] 2.5a e2e: update the specs that use the moved routes or words (`basics`, `workspace`, `household`, `unit-1-jobs-list-board`, `unit-5-triage-deck`, `unit-7-profile-docs`, `unit-9-today`, `unit-10-files-mobile`). Verify: `cd e2e && npm test` (needs `web` built, unsandboxed, ports 18100+).
- [ ] 2.6 Full web checks. Manual: the shell on desktop and on the iPhone PWA, in light and dark:
  - the dock clears the home indicator
  - the last list item is not hidden behind the dock
  - More works
  - `+` works

## PR 3: Today

- [x] 3.1 `today/TodayView.tsx`:
  - a serif greeting and date
  - a status strip of pills deep-linking to `/new`, `/saved?…` and the follow-ups anchor, in place of the `StatTile` grid
  - the Up next card, chosen from the `/api/today` data in this order: overdue follow-up, interview today, reply waiting, New count, saved to apply
- [x] 3.2 Layout: `lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)]`. The stream (FollowUps, replies, saved to apply) goes left; agenda, `Momentum` and `GoalCard` go right. Add a calm empty state.
- [x] 3.3 Remove `StatTile` from `components/ui/` if nothing else uses it.
- [x] 3.4 Update `today.test.tsx` (Up next choice order, pills link targets). Run the full checks, then the manual pass in light and dark, on desktop and the phone.

## PR 4: New

- [x] 4.1 `new/TriageCard.tsx` (renamed `NewCard.tsx`), with rubric maxima read from the API:
  - anatomy per spec: the title at `text-base` serif, the rubric, and the dealbreaker callout
  - remove the stamps and `border-[3px]`; add the edge glow (inset shadow from a status token) and a small glass Save/Skip pill whose opacity follows drag progress
- [x] 4.2 `new/useSwipeGesture.ts` and `CardStack.tsx`: tilt limited to ±6°, spring snap-back (`--ease-spring`), and throw-out. Under `prefers-reduced-motion`, a crossfade.
- [x] 4.3 `new/ActionDock.tsx`: a floating action bar (Undo, Skip, Open, Save) with 44px targets, glass on mobile.
- [x] 4.4 `new/TriageView.tsx` (renamed `NewView.tsx`):
  - at `lg`, a split pane: a 340px rail (a restyled `TriageList`) and a preview card
  - keys J/K/↑/↓ move, S saves, X skips, Z undoes, Enter opens
  - drop the Deck/List toggle; below `lg` the deck stays
- [x] 4.5 Delete the temporary deck allowances from `uiContract.test.ts`. Update `newDeck.test.tsx` (keys, split pane at `lg`, no stamps).
- [ ] 4.6 Full automated checks pass (web + e2e). Manual pending owner walk: swipe on the iPhone, keyboard on the Mac, reduced motion on both.

## PR 5: Saved and Job Detail

- [x] 5.1 `jobs/JobsView.tsx`:
  - rows of at most 2 lines with at most 2 indicators (stage, dealbreaker or follow-up)
  - a new `components/ui/FitPill.tsx` (tabular, semantic tint, `—` when unscored) in place of the row `ScoreRing`
  - rows sit in one card with `divide-y`
  - the toggle labels become List and Board
- [x] 5.2 `jobs/PipelineView.tsx`: Board styling with compact cards, stage dots and the Fit pill, keeping the drag behaviour.
- [x] 5.3 `job/JobPage.tsx`:
  - at `lg`, two columns: the left has the header and the tabs (Overview, Activity, Documents); the right is a sticky 320px rail built from `job/fit/FitTab.tsx` parts plus Stage or Save/Skip, the posting link, an empty Company section and `CommuteBadge`
  - on mobile, 4 segments
  - `tabs.ts`: `fit` maps to `overview` at `lg`
- [x] 5.4 Drop the `max-w-[760px]`-style narrow wrapper. Long text stays within `max-w-[68ch]`. The contract may need an allowance for the `ch` measure, or use a `--measure` token.
- [x] 5.5 Update `jobsListBoard.test.tsx`, `workspace.test.tsx` and `jobOverviewFit.test.tsx`.
- [ ] 5.6 Full automated checks pass (web + e2e). Manual checklist below + `project-verify-archive` pending owner review.

## Manual checklist (every PR, the views it touches)

- Light, dark and System, with Cobalt plus one other preset.
- Mac Safari or Chrome at 1440px and 900px. iPhone installed PWA, portrait.
- Keyboard only: Tab order, a visible focus ring, and ⌘K.
- VoiceOver on the iPhone: the dock tabs and `+` are announced.
- `prefers-reduced-motion`: no tilt or spring, crossfades only.

## Rollout

- This change is web only, so there is no DB backup or migration. The server's SPA fallback (`crates/api/src/lib.rs:52`) already serves `index.html` for `/new`, `/saved` and `/profile`.
- Deploy after each PR merges, under the usual owner approval.
- Rollback image tag: `career-os-app:pre-evo22-<n>`.

## Execution notes / deviations

- PR 1: dark `--status-bad` moved from `#ec5f69` to `#ef6a73`. The new dark surface (`#1c1e23`) dropped it to 4.38:1 on its own soft fill; it is now 4.71:1.
- PR 1: picker swatches show their own preset through `data-accent-swatch` (index.css), in a new `SwatchPicker` primitive, so feature code doesn't import Base UI.
- PR 1: `--fit-vibe` was renamed to `--fit-company`. The label text changes in PR 2.
- PR 1: `--border-control` dark became `#6e7480`, to stay at 3:1 on the lighter dark surface.
- PR 2: the sidebar has no New count badge. It would add a jobs query to every page, and it isn't an acceptance criterion; it can come with PR 4.
- PR 2: the Today funnel keeps its first bar as the base for the percentages. It is relabelled "All jobs" (it was "Found"), and the saved step is labelled "Jobs".
- PR 2: the archived stage label is now "Archived" (it was "Closed"), and the Fit tab's "Triage score" is now "First-pass score".
- PR 2: `theme-color` and the manifest colours now use the Cobalt frame (`#e6e8ed` / `#161922`), because the phone backdrop is the frame. They are static, so other accents keep the Cobalt status-bar tint.
- PR 2: the old `/jobs` (no id) redirects to `/saved`, and `/` carrying any Jobs filter redirects to `/saved` with the same filters.
- PR 3: `StatTile` stays in `components/ui/`; the Saved list still uses it, so it goes with PR 5. The Up next choice order has its own test file (`todayUpNext.test.tsx`) beside `today.test.tsx`.
- PR 3: the header "Add job" button left Today; the sidebar and the phone `+` button already add a job. The unit-9 e2e now clicks the "saved to apply" pill instead of the old stat tile.
- PRs 4–5 (consolidated onto `yaaf-some/evo-22-complete` with PRs 1–3 and merged `origin/main`):
  - Shared `GlassPill` and `FloatingBar` (`components/ui/Glass.tsx`) own `.glass` inside `components/ui/` per the UI contract.
  - `NewCard` keeps `text-2xl font-serif-title` on the card title so `uiContract.test.ts`'s serif rule stays intact.
  - `StatTile` remains in `components/ui/` because `QueueComplete` and `RescorePanel` still use it; `JobsView` replaced its 4-tile grid with horizontal status filter pills.
  - Desktop `JobPage` surfaces `DeepAnalysisSection` below `OverviewTab` (`hideFitSummary`) while keeping `FitScoreCard` and `CompanyScoutCard` in the sticky 320px right rail.
  - AI control center moved out of `SettingsView` into its own `/ai` view (`features/ai/LocalAiView.tsx`) in `SECONDARY_NAV` (sidebar + mobile More sheet, Command Palette, StatusFooter, AlertBanner) with tabs for Providers (Claude, ChatGPT/Codex, Antigravity + `llama.cpp`/Ollama/MLX local runtime controls & models folder), Routing, Tuning, and live Activity per owner review.
