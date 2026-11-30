# EVO-22: Tactile redesign (contract, tokens, shell, views)

**Status:** In Progress (approved 2026-11-30, owner: "the rest is fine"; Jobs tab renamed Saved, first stage Jobs)
**Linear:** JOB-29.
**Direction:** `docs/design/` (PR #79). **Mockup:** private artifact "Career OS tactile mockup"; values marked *(mockup)* below are starting points and may be tuned after the owner's review.
**Supersedes:** the EVO-12 visual direction (the token *architecture* from EVO-12 stays) and the UI scope of EVO-13 (Triage Inbox) and EVO-14 (Pipeline Hub). EVO-14's Google context drawer API (`/api/jobs/:id/context`) stays its own ticket.

## Problem

1. **The visual direction changed.** The owner replaced EVO-12's flat hairline, Linear-monochrome look with a tactile Apple/Craft/Arc one: a tinted frame, neutral cards with soft elevation, frosted floating chrome, springs, and an accent colour the user picks (`docs/design/`).
2. **The contract blocks the new direction.** `AGENTS.md` § UI Design Contract and `web/src/__tests__/uiContract.test.ts` forbid card shadows, `rounded-xl`, weight 600, more than three type sizes and any accent other than terracotta. `tokenContrast.test.ts` checks one accent only.
3. **The navigation is flat and the words are old.** There are six equal routes with Jobs as home, and Sources is pushed into a header icon on mobile. The app says "Triage" and "Files", and labels the Fit parts and stages inconsistently (Vibe vs Culture, Interviewing vs Interview, a "Found" pseudo-stage).
4. **The views are dense.** Today uses a 4-box `StatTile` grid. List rows carry a `ScoreRing` donut and up to six badges. Job Detail is one narrow 760px column with four tabs. The New deck uses rotated Tinder-style stamps.

## Goals

- **G1 Contract.** `AGENTS.md` and the contract tests describe and enforce the new system: card and floating elevation through tokens only, radii `sm`/`md`/`lg`/`xl`/`full`, weights 400/500/600, the type roles in `docs/design/visual-system.md`, and frosted glass only on floating chrome.
- **G2 Tokens and accent presets.** One `light-dark()` token set: a tinted frame and canvas (`color-mix` with the accent), neutral surfaces, and five accent presets (Cobalt as the default, then Terracotta, Sage, Plum, Graphite) applied with `data-accent` on `:root` before first paint. Every preset passes WCAG AA in both schemes on every background, and a test enforces it.
- **G3 Shell and routes.**
  - **Desktop:** an Arc-framed shell. The sidebar sits on the tinted frame (Today, New, Saved | Profile, Sources, Settings) and the content is a rounded, raised canvas.
  - **iPhone:** a floating frosted 4-tab dock (Today, New, Saved, More) with a separate `+` button.
  - **Routes:** `/` is Today, `/new`, `/saved` (every job, as the Jobs list today), `/jobs/$jobId`, `/profile`, `/sources`, `/settings`. Old URLs redirect.
- **G4 Words.** All UI copy uses the agreed terms (`docs/design/README.md` § Terminology).
- **G5 Views.**
  - **Today:** a greeting, a status strip, an "Up next" card, and two columns.
  - **New:** a deck with edge glow on mobile, and a split-pane inbox with J/K/S/X/Z/Enter on desktop.
  - **Saved:** calm 2-line rows with a numeric Fit pill, and a Board view.
  - **Job Detail:** two columns with a sticky rail on desktop, and a 4-segment sheet on mobile.

## Non-goals

- The Company scout research itself (EVO-21). Here the rail only shows the Company part's score, plus an empty Company section that EVO-21 fills.
- API or schema changes. Field names stay (`vibe_culture`, `shortlisted`, `screen`, `interview`); only labels change.
- The Google context drawer (EVO-14 API), Application Studio (EVO-15), and any new data on Today.
- Webfonts, polyfills or new UI libraries. Base UI stays; springs are CSS only.

## Design

### Tokens (`web/src/index.css`)

| Token | Light | Dark | Notes |
|---|---|---|---|
| `--bg-frame` | accent 6% over `#f2f1ee` | accent 8% over `#0f1013` | sidebar and phone backdrop *(mockup)* |
| `--bg-canvas` | accent 2.5% over `#fbfaf8` | accent 4% over `#15161a` | desktop canvas *(mockup)* |
| `--bg-surface` / `--bg-raised` | `#ffffff` / `#f3f2ef` | `#1c1e23` / `#24262c` | neutral |
| `--text-muted` | `#5f5f67` | `#8e929b` | lowest 5.10 (light) / 4.85 (dark) across presets and backgrounds |
| `--shadow-card`, `--shadow-canvas`, `--shadow-floating`, `--elevation-overlay` | two-layer soft shadows | deeper in dark | utilities `shadow-card`, `shadow-canvas`, `shadow-floating`, `shadow-overlay` |
| `--bg-glass` | white 72% | `#22242a` 68% | plus `blur(18px) saturate(160%)` |
| Radii | `sm` 6px, `md` 10px, `lg` 16px, `xl` 22px | | plus `full` |
| `--ease-spring` | `cubic-bezier(0.34, 1.35, 0.64, 1)` | | |

**Accent presets** (`--accent` / `--accent-strong`, light then dark). Contrast was checked on 2026-11-30 against the frame, canvas, surface and raised backgrounds, with the frame and canvas mixed in **oklab**, as the CSS does:

| Preset | Light | Dark | Lowest `--accent-strong` text contrast (light / dark) |
|---|---|---|---|
| Cobalt (default) | `#3a5ccc` / `#2f4fb8` | `#7d9bff` / `#9db4ff` | 5.86 / 7.49 |
| Terracotta | `#c85a32` / `#a8452a` | `#f0a585` / `#f0a585` | 4.90 / 7.51 |
| Sage | `#2f7d5b` / `#226548` | `#6fcf9f` / `#8ad9b0` | 5.71 / 9.10 |
| Plum | `#7a4cc2` / `#6a3db0` | `#b496f5` / `#c4abf7` | 5.91 / 7.57 |
| Graphite | `#4a5260` / `#3a414d` | `#a8b0bd` / `#c3c9d2` | 8.28 / 9.08 |

**Fit hues.** `--fit-*` becomes one accent ramp, and the parts are told apart by their labels. That follows the rule that colour means status. The Fit pill's tint is semantic: good at 80 and above, warn at 65–79, neutral below 65.

### Contract changes (`AGENTS.md`, `uiContract.test.ts`)

- **Shadows:**
  - `shadow-card` is allowed on Tier 2 surfaces, through the `Card`/`PaperSheet` primitive only.
  - `shadow-canvas` is allowed in the shell.
  - `shadow-floating` and `shadow-overlay` stay inside `components/ui/` and the shell's dock.
  - Raw `shadow-sm`/`md`/`lg`/`[…]` stay banned.
- **Radii:** `rounded-xl` is allowed. `2xl` and above stay banned.
- **Weights:** `font-semibold` is allowed for section headings, Fit figures and the monogram. `bold` and heavier stay banned.
- **Type:** `text-2xl` (serif titles), `text-base` (job title in the New card and the Up next headline), `text-sm`, `text-xs`, and `text-2xs` (dock labels and keycaps). No more than 4 content sizes per view.
- **Glass:** the `backdrop-blur*` utilities and `.glass` are allowed only in `components/ui/` and `components/AppShell.tsx`.
- **Fit maxima** come from the API for each part (no hardcoded 35/25/25/15), so EVO-11's retune needs no UI change.
- **Removed:** the `deckOwned` exception, because the stamps go.
- **Kept:** no raw colours, the token utilities, the 4/8px grid, control heights, motion-reduce variants, sentence case, and no nested bordered cards.

### Shell and routes

- **`AppShell.tsx`:**
  - Desktop: the sidebar on `bg-frame` with no border, and `main` inside a `rounded-xl` canvas (`m-2`, `shadow-canvas`) up to `max-w-6xl`.
  - Mobile: a minimal header (title plus search), and a floating dock (`fixed`, insets plus `env(safe-area-inset-*)`, `rounded-full`, glass).
  - The More tab opens a `Sheet` with Profile, Sources and Settings.
  - The `+` button opens `QuickAddDialog`.
- **`routes/router.tsx` redirects:** `/today` → `/`, `/triage` → `/new`, `/files` → `/profile`, `/jobs` (no id) → `/saved`, and `/tracker` → `/saved?view=pipeline` (the existing search value; the label becomes "Board"). A `/` request carrying Jobs search params (the old Jobs home, e.g. `?view=pipeline` or filters) redirects to `/saved` with the same params, so saved links keep working.
- **Feature folders:** `features/triage` becomes `features/new` and `features/files` becomes `features/profile`, so code and UI use the same names.

### Views

The patterns follow `docs/design/views-and-patterns.md`:

- **Today:** a serif greeting and date, then a strip of status pills (tappable, deep-linking) in place of `StatTile`, then the Up next card, then the follow-ups, needs-a-reply and saved-to-apply stream (65%), and agenda plus momentum (35%). The "Found" stage leaves the chart.
- **New:**
  - **Mobile:** the deck card with the rubric, an edge-glow, a small Save/Skip pill badge, tilt of 6° or less, spring snap-back, and a floating action bar (Undo, Skip, Open, Save).
  - **Desktop (`lg:`):** split pane: a 340px queue rail plus the preview with keyboard shortcuts. The Deck/List toggle goes away, because the split pane replaces List.
- **Saved:** rows show the title on line 1 and Company · Location · Pay on line 2, with at most two indicators (stage or dealbreaker or follow-up) and the Fit pill. `ScoreRing` stays only where a single large figure is shown. Board gets the same card style.
- **Job Detail:**
  - **Desktop:** a left column with the header and the Overview/Activity/Documents tabs, and a sticky 320px right rail with Stage or Save/Skip, the posting link, the Fit rubric, an empty Company section, and Logistics/Commute.
  - **Mobile:** four segments (Overview, Fit, Activity, Documents).
  - **Tabs:** `?tab=fit` stays valid. On desktop it shows Overview, because Fit is always visible in the rail.

## Acceptance criteria

1. `AGENTS.md` § UI Design Contract matches this spec, and `uiContract.test.ts` enforces each rule listed under Contract changes. Each new allowance has a test that fails on the banned neighbour (e.g. `shadow-lg`, `rounded-2xl`, `font-bold`).
2. `tokenContrast.test.ts` checks **every preset × both schemes**:
   - `--accent-strong` text ≥4.5:1 on the frame, canvas, surface and raised backgrounds
   - `--accent-ink` on `--accent-strong` ≥4.5:1
   - `--accent` against the surface ≥3:1
   - all text tokens ≥4.5:1 on the tinted frame and canvas
3. The accent picker in Settings → Appearance persists `career-os-accent`. `web/public/boot.js` applies it before first paint, and an unknown value falls back to Cobalt.
4. The routes in G3 work. Every redirect listed above has a test, and old Jobs search params survive the move to `/saved`.
5. No user-facing label says Triage, Files, Jobs (as the tab or page title), Saved (as a stage), Vibe, Culture (as a Fit part), Interviewing, Recruiter screen or Found. A test matches whole quoted label strings case-sensitively, so a phrase like "Not found" passes.
6. The desktop sidebar has two groups. The mobile dock has 4 tabs plus `+`. More opens Profile, Sources and Settings. Every control has a 44px floor on coarse pointers and an `aria-label` when it shows only an icon.
7. **Today:** no `StatTile` grid, an Up next card, and the 2-column layout from `lg` up.
8. **New:** split pane at `lg` with J/K/↑/↓/S/X/Z/Enter. On mobile the deck has no stamps, a spring snap-back, and a reduced-motion crossfade.
9. **Saved:** rows are at most 2 lines with at most 2 indicators plus the Fit pill, and lists contain no `ScoreRing`.
10. **Job Detail:** at `lg` the rail is sticky and the Fit rubric shows Role, Level, Company and Logistics. On mobile there are 4 segments.
11. All checks pass: `npm run typecheck`, `npm test`, `npm run build`, the e2e specs that touch the moved routes (`cd e2e && npm test`; not in CI, so they're run by hand), plus the manual checklist (plan.md) in light and dark, on desktop and on the installed iPhone PWA.

## Docs impact

- `AGENTS.md`: the UI Design Contract is rewritten.
- `docs/design/visual-system.md`: final token values, once tuned.
- `docs/glossary.md`: already updated in PR #79.
- `project/evolution.md`: EVO-22 is added, and EVO-13/EVO-14 are marked as superseded for their UI.
- `docs/architecture.md`: the web route list, if it has one.
