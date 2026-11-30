# EVO-22: The contact-sheet world and the shared game

**Status:** Proposed
**Linear:** none yet (local id)
**Track:** E (UX). It comes after EVO-21, which decided the direction (`project/changes/EVO-21-impeccable/decision.md`), and before EVO-13. EVO-13, 14 and 15 are then built in this world.

## Problem

In EVO-21 the owner chose **B2 Contact sheet**, gamified, and asked for the new world to land before EVO-13. Today the app still has:

1. **The EVO-12 world:** warm paper and terracotta, a serif for titles. The AGENTS.md contract (rules 2 and 5), `tokenContrast.test.ts` and `DESIGN.md` all describe it.
2. **A game that breaks the rules the owner just agreed to:**
   - The streak resets to zero and pushes volume ("Do one thing today to keep it", `today/GoalCard.tsx:72-77`).
   - Generic confetti fires on three events (`ui/Confetti.tsx`).
   - There's no XP or level, and no rest day.
3. **Two contrast misses on tinted backgrounds (4.3:1)** that the contrast test can't see, because it only checks plain surfaces.

## Goals

1. **Replace the world in one place.**
   - **Palette:** photo-paper and darkroom tokens, film black, and one **grease-pencil red** used only for selection and verdict marks.
   - **Type:** Archivo and IBM Plex Mono, self-hosted, replacing the system serif and sans.
   - Light and dark both stay first-class.
2. **Keep `status-bad` distinct from pencil red** so "selected" and "error" never look alike.
3. **Rewrite the AGENTS.md contract rules** that name the old world (2, 5) and add a pencil-red rule. Extend `tokenContrast.test.ts` to tinted pairs (`*-soft` backgrounds and the alert tint).
4. **Add the world's signature primitives** to `components/ui/`:
   - `PencilMark`: a hand-drawn circle or cross;
   - `FilmStrip`: a row of frames with marks;
   - `Stamp`: a level, "developed" or milestone stamp.
5. **Implement the shared game rules** (decision.md, round 2) on the server and show them in the current screens:
   - **XP:** +1 a triage decision, +5 a follow-up, +10 a tailored application sent, +15 an interview logged. Replies and offers are milestones with no XP.
   - **Run:** a day counts with one decision or more; one rest day a week; a missed day pauses the run rather than resetting it.
   - **Levels** with titles, plus the existing weekly goal.
   - **Celebrations:** a `Stamp` for a level-up, a finished queue and a met weekly goal. It's static under reduced motion, and never fires for a rejection.
6. **Replace `DESIGN.md`** with the contact-sheet world (`/impeccable document`), and update the `theme-color` metas and the manifest.

## Non-goals

- **The screen rebuilds and the shared baseline from EVO-21:** landing on Today, the phone tabs, the banner as a status line, the board controls, splitting Settings. Those are EVO-13 (Triage, Today) and EVO-14 (Jobs, board). This change only re-skins every screen through tokens and swaps the game mechanics in place.
- The full-screen feed layout for Triage (EVO-13 tests it).
- New AI features, and any change to how jobs are scored.

## Design

### Tokens (`web/src/index.css`)

Every colour stays one `light-dark()` pair, and the semantic names stay the same so feature code doesn't change. The values below are a starting point; the contrast tests decide the final ones.

| Token | Light | Dark | Notes |
|---|---|---|---|
| `--bg-canvas` | `#f3f2ef` paper grey | `#0b0a0a` darkroom | |
| `--bg-surface` | `#ffffff` print | `#161414` | |
| `--bg-raised` | `#e9e7e2` | `#211e1d` | |
| `--bg-film` *(new)* | `#121010` | `#2e2a28` | Film strips and rebates |
| `--text-primary` | `#121212` | `#eeeae8` | |
| `--text-secondary` / `--text-muted` | `#45423e` / `#5c5853` | `#bdb6b2` / `#a19995` | |
| `--accent` / `--accent-strong` | ink `#121212` | `#eeeae8` | The primary button is ink on paper (as in the comp) |
| `--pencil` *(new)* | `#c4241a` | `#ff6a5c` | Only for `PencilMark`, selection and the current nav item |
| `--status-bad` | wine `#8f1d4a` | `#f27aa8` | Moved off vermilion (question 1) |
| `--status-good` / `--status-warn`, stage hues | Kept, rechecked | | |

The current nav item and links take `--pencil`; focus rings use `--pencil` at 3:1 or better. The ink primary button means "at most one primary per viewport" stays visually true.

### Type

- `@fontsource/archivo` (400/500/600) and `@fontsource/ibm-plex-mono` (400/500). Both are SIL OFL, pinned, bundled by Vite and served from `'self'` (the CSP already allows `font-src 'self'`). Only the Latin subsets, about 120 KB in total.
- **Contract rule 5 becomes:**
  - Archivo for titles and body; Plex Mono only for frame numbers, edge codes and figures in tables.
  - Sizes stay `text-2xl` / `text-sm` / `text-xs`; the title weight is 600.
  - The serif is retired.

### Primitives

- **`PencilMark`** (`kind: 'circle' | 'cross'`): an inline SVG path drawn with `stroke-dasharray` when motion is allowed, static otherwise; `aria-hidden`. The meaning is always in text next to it.
- **`FilmStrip`**: a frames list with monogram, state (`saved | skipped | current | upcoming`) and an accessible list label ("3 of 8 marked: 2 saved, 1 skipped").
- **`Stamp`**: a rotated bordered label in pencil. It shows a brief stamp animation for celebrations and is static under reduced motion.
- **`ScoreRing`** is restyled as a pencil circle around the figure. Its API is unchanged.
- **`Confetti`** is deleted, and its three call sites use `Stamp`.

### The game (server)

- `crates/api/src/routes/workspace/momentum.rs` gains a `game` block in `MomentumResponse`, computed from the dated actions it already loads (triage verdicts, stage events, follow-ups, activities):
  - `{ xp, level, levelTitle, nextLevelXp, run: { days, restDaysLeft, paused }, weekly: { goal, done }, milestones[] }`
  - Pure functions with unit tests for the XP table, level thresholds, and the rest-day and pause rules.
- **Level thresholds:** 0/50/150/300/500/750/1,050/1,400 (question 2), with titles from the darkroom (e.g. "Loader", "Shooter", "Printer", "Editor").
- **No new tables.** XP is derived, so it can't drift, and changing the rules re-derives history.

### The game (web)

- **Today:** the `GoalCard` streak line becomes a run of rolls (a week strip with the rest day dashed), an "exposures" XP bar with a level `Stamp`, and the weekly goal.
- **Triage:** the session counter shows "+N XP", and the finished queue shows a "developed" `Stamp` instead of confetti.
- **Documents:** confetti becomes a `Stamp`.
- This is the minimum in-place change; EVO-13 lays out Today and Triage properly.

## Acceptance criteria

1. Every screen renders in the new palette and fonts in light and dark, with no old terracotta or serif left (a grep for the old hex values and `font-serif` is clean).
2. `tokenContrast.test.ts` checks the new pairs and the tinted pairs, and passes: text 4.5:1; pencil, focus and control borders 3:1.
3. `uiContract.test.ts` still passes. The new rule fails if `--pencil` or `text-pencil` is used outside `components/ui/`, the nav and the allowed verdict and selection files.
4. **AGENTS.md rules 2 and 5** describe the contact-sheet world, and a new rule describes pencil red. `DESIGN.md` is regenerated, with no copied hex values.
5. `momentum` returns `game` with tested rules. Unit tests cover the XP table, levels, a rest day, a paused run that resumes, and the fact that replies and offers give 0 XP. The OpenAPI and TS client are regenerated.
6. **The old game is gone:** the streak line and `Confetti` are removed. Today shows the run, XP, level and goal, and the end of the queue shows the "developed" stamp. Celebrations are static under `prefers-reduced-motion`.
7. The `theme-color` metas and manifest colours match `--bg-canvas`.
8. **Checks:**
   - Rust: fmt, clippy `-D warnings`, test.
   - Web: typecheck, test, build.
   - `npm audit` and `cargo audit` are clean.
   - `impeccable detect` shows no new findings on `web/src` and the rendered routes, compared with the EVO-21 baseline.
9. **Manual:** each touched page in light and dark, on desktop and a real iPhone (installed PWA).

## Open questions (recommended answers in bold)

1. **`status-bad` hue:** **wine (`#8f1d4a` light / `#f27aa8` dark)**, or keep red and move the pencil to blue (that loses the darkroom grease pencil).
2. **Level curve:** **8 levels, about 1,400 XP to the top**. At roughly 25 decisions and 2 applications a week, that's about 3 months to the top level. Or an open-ended curve.
3. **Delivery:** **two PRs under this spec.** PR A is the world (tokens, fonts, contract, tests, primitives, DESIGN.md). PR B is the game (server rules and web swap). Or one PR.

## Docs impact

- `AGENTS.md` (UI contract rules 2, 5, a new pencil rule, and rule 10's reference to DESIGN.md), `DESIGN.md` (regenerated), `docs/glossary.md` (XP, run, rest day, level), `project/evolution.md`, `project/STATE.md`.
