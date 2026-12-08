# Career OS — UI/UX Design Direction Handoff

**Status:** Direction and terminology agreed (2026-11-30). Terms: [`docs/design/README.md` § Terminology](../docs/design/README.md#terminology).
**Full Guidelines:** See [`docs/design/README.md`](../docs/design/README.md) ([Visual System](../docs/design/visual-system.md), [Navigation & Shell](../docs/design/navigation-and-shell.md), [Views & Patterns](../docs/design/views-and-patterns.md)).
**Supersedes:** Previous design tokens flat-hairline / Linear-monochrome design work (PR removed by owner).

---

## 1. Agreed Visual & Product Direction

- **Core Aesthetic:** **Tactile consumer-polished (Apple / Craft / Arc)** — soft layered depth, subtle translucency, expressive springy micro-interactions, mobile-native feel first.
- **Color & Surface Mood:** **Arc-style subtle tinting** — crisp, neutral content cards floating over a gently tinted canvas/sidebar, driven by a **user-pickable accent** (curated accessible presets that maintain WCAG contrast in both light and dark modes via `light-dark()` + `color-mix()`).
- **Typography:** **Craft-style sans + serif pairing** using the **Apple system font stack** (`SF Pro` for UI/controls, `New York` / `Georgia` serif for page & job titles, `SF Mono` with tabular numerals for metrics/meta). Zero webfont downloads; crisp native rendering on macOS/iOS Safari PWA.
- **Depth, Glass & Motion Calibration:** **Balanced tactile (Craft / Things sweet spot)** —
  - Soft ambient elevation on primary cards (gentle shadows + subtle soft borders, replacing the flat 1px hairline rule).
  - Frosted glass (`backdrop-filter`) reserved for floating chrome (mobile dock, modals/sheets, sticky bars) to stay fast and clean on iOS Safari.
  - Crisp spring transitions on taps, swipes, and tab switches (respecting `prefers-reduced-motion` per rule).

---

## 2. Agreed Information Architecture & Shell

- **Navigation Structure (3+1, Today-first):**
  - **Home (`/`):** **Today** (daily command center).
  - **3 Daily Modes:** Today, New (was "Triage"), and Saved (List / Board).
  - **Secondary Utilities (`Profile`, `Sources`, `Settings`):** Grouped in a secondary section of the desktop sidebar, and consolidated into a clean 4th **More** tab on mobile (eliminating the awkward 5-tab bar + orphan header icon).
- **Desktop & Mobile Shell:**
  - **Desktop:** **Arc-framed shell** — softly tinted sidebar framing a slightly elevated, rounded content canvas.
  - **Mobile (iPhone PWA):** **Floating frosted-glass 4-tab pill dock** above the home indicator with a detached `+` quick-add button.

---

## 3. Agreed View-Level UX Patterns

- **Today (`/`):** **Daily briefing + focus stream** —
  - Warm serif greeting + compact interactive status strip (replacing the heavy 4-box `StatTile` KPI grid).
  - Prominent **"Up next" focus action card** (e.g., due follow-ups or waiting intake queue).
  - Layered cards for Replies / Agenda and Weekly Momentum.
  - Desktop: balanced 2-column asymmetric layout (action stream left, agenda + momentum right); Mobile: clean vertical stack.
- **New (`/new`, was "Triage"):** **Adaptive interaction model** —
  - **Mobile:** Refined tactile spring-physics card deck with subtle directional edge tinting (removing the loud rotated Tinder-style `SAVE`/`SKIP` stamps) + floating action bar.
  - **Desktop:** Fast **split-pane inbox** (scannable queue rail on the left + full role preview & keyboard shortcuts on the right).
- **Saved List & Fit Score:** **Calm scannable rows + subtle numeric fit pill** —
  - Replace per-row SVG `ScoreRing` donuts with a crisp tabular numeric score pill tinted by match strength.
  - Cap list rows to 2 clean lines + only high-signal status indicators (Stage, Dealbreaker, or Follow-up), reducing badge clutter.
  - Reserve the full visual 4-part Fit breakdown for the New card and Job Detail rail.
- **Job Detail (`/jobs/$jobId`):** **Two-column workspace on desktop, segmented sheet on mobile** —
  - Desktop: posting / documents / activity on the left, paired with a sticky right rail for Stage, 4-part Fit breakdown, Logistics/Commute, and quick Actions.
  - Mobile: compact header card + segmented tabs.

---

## 4. Next Session — Pick Up Here

1. **Terminology: done (2026-11-30).** Triage → **New**, Jobs tab → **Saved** (every job; first stage named **Jobs**), Files → **Profile**, Fit parts **Role, Level, Company, Logistics**, one-word stages, **Jobs** (not roles), **List / Board**. See `docs/design/README.md` § Terminology and `docs/glossary.md`. Company research (company site, news via SearXNG, owner-pasted notes such as a Glassdoor rating; Glassdoor itself can't be fetched) is company scout (cut) (JOB-28), a bounded local agent.
2. **Update UI Design Contract:**
   - Reconcile `AGENTS.md` (UI Design Contract) and `web/src/__tests__/uiContract.test.ts` with this new tactile Apple/Craft/Arc direction (soft card elevation, Arc canvas tinting + user-pickable accent tokens, frosted floating chrome).
3. **Choose Next Execution Step:**
   - Either build a quick interactive HTML visual mockup (light/dark, desktop/mobile, accent switcher) to validate the feel, or go straight to an OpenSpec `spec.md` + `plan.md` for staged implementation.
