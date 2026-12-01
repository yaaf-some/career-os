# Views & Interaction Patterns

This guide translates the visual system and 3+1 shell into concrete UX patterns for each core screen, plus component density rules and anti-patterns.

---

## 1. Today (`/`) — Daily Briefing & Focus Stream

**Job to be done:** Tell the user in 3 seconds what matters today and let them act on it immediately.

### Structure

1. **Warm Editorial Greeting + Compact Status Strip:**
   - Serif greeting (e.g., *"Good morning"* or *"Today"*) with date.
   - Directly underneath, a **compact horizontal status strip** of tappable summary pills (e.g., `2 follow-ups due` · `1 reply waiting` · `12 new jobs` · `5 saved to apply`). Replaces the heavy 4-box `StatTile` KPI grid.
2. **"Up Next" Focus Card:**
   - One prominent Tier 2 card highlighting the highest-leverage next step right now (e.g., overdue follow-ups, an interview today, or a one-tap *"Review 12 new jobs →"* launch into New when follow-ups are clear).
3. **Asymmetric Two-Column Layout (Desktop) / Clean Stack (Mobile):**
   - **Primary Column (Left, ~65%):** Actionable stream — **Follow-ups due** (with one-tap complete/snooze) and **Needs a reply** (recruiter emails with direct Gmail jump and job link), followed by **Saved, ready to apply**.
   - **Secondary Column (Right, ~35%):** **Upcoming Agenda** (interviews & upcoming follow-ups) and **Weekly Momentum / Goal** (quiet progress card, never loud gamification).

**Empty State:** When everything is caught up, Today feels genuinely peaceful — a calm confirmation card with a subtle prompt to scan sources or review saved jobs.

---

## 2. New (`/new`) — Adaptive Review

**Job to be done:** Process newly found jobs quickly and confidently, with zero gimmicks.

### Mobile Pattern: Refined Tactile Card Deck

- **Single elevated Craft-style card** centered cleanly between a minimal progress header and a floating action bar.
- **Card anatomy (top to bottom):**
  1. Company monogram + company name + relative age + source line.
  2. Serif job title + location / remote policy / compensation.
  3. Compact **4-part Fit Rubric** (Role, Level, Company, Logistics) with overall numeric score pill + any Dealbreaker callout.
  4. Key highlights / posting preview + tap to expand full Job Detail.
- **Swipe feedback (no dating-app stamps):**
  - Dragging right/left applies smooth 1:1 translation, slight tilt (`≤ 6deg`), and a **soft directional edge glow + subtle floating pill badge** (`Save` / `Skip`) — replacing the old rotated `-rotate-12`, thick `3px` uppercase Tinder stamps.
  - Spring snap-back if released below threshold; smooth throw-out on commit.
- **Floating Action Bar:** Tactile pill dock below the card with `Undo`, `Skip`, `Open`, and `Save`, all `≥ 44px` hit targets.

### Desktop Pattern: Fast Split-Pane Inbox

- On desktop (`lg:`), default to a **split-pane inbox** (with an optional toggle to focused card view if preferred):
  - **Left Rail (~340px):** Scannable queue list with filter/sort bar, search, and bulk selection. Each item shows Title, Company, and a subtle numeric Fit pill.
  - **Right Pane (fluid):** Full tactile role preview card showing the 4-part Fit breakdown, logistics/commute, dealbreakers, posting highlights, and inline `Save` (`S`) / `Skip` (`X`) / `Open Full View` (`Enter`) actions.
  - **Keyboard-first:** `J`/`K` (or `↑`/`↓`) to move, `S` to save, `X` to skip, `Z` to undo, `Enter` to open full detail.

---

## 3. Saved (`/saved`) — Calm Scannable List & Pipeline

**Job to be done:** Search, filter, and track every role and active application without visual overload.

### List View Row Anatomy

Every job row is intentionally calm and scannable:

```text
+-------------------------------------------------------------------+
|  [M]  Staff Frontend Engineer                             [ 88 ]  |
|       Acme Corp · Remote (US) · $190k–$220k   ● Interview · Mar 4 |
+-------------------------------------------------------------------+
```

- **Max 2 primary lines of text:**
  - Line 1: Role title (`text-sm font-medium text-primary`).
  - Line 2: `Company · Location · Compensation` (`text-xs text-muted`).
- **At most 2 high-signal inline indicators:** Stage pill (when in pipeline) + Dealbreaker or upcoming Follow-up if present. Secondary tags and metadata live inside Job Detail, not piled onto list rows.
- **Fit Score Pill (replaces per-row `ScoreRing` SVG):** A crisp, tabular-numeral pill (e.g., `88`) with a subtle semantic tint (strong / moderate / weak) or neutral `—` when unscored. Fast to scan vertically down a column.
- **Dividers, not nested cards:** Rows sit inside a single elevated Tier 2 sheet separated by subtle `divide-y divide-hairline` rules with smooth hover/tap states.

### Board View (Pipeline)

- Clean stage columns (`Jobs`, `Applied`, `Screen`, `Interview`, `Offer`) with subtle stage dot markers, compact draggable cards (company, title, fit pill, next follow-up), and smooth drag elevation.
- Filter bar, saved views, and bulk actions sit cleanly in a collapsible/compact toolbar above the list or board.

---

## 4. Job Detail (`/jobs/$jobId`) — Two-Column Workspace

**Job to be done:** Evaluate a role deeply, tailor application materials, and manage emails/follow-ups without constant tab-switching.

### Desktop Layout (Two-Column)

```text
+-----------------------------------------------------------------------+
|  ← Back to Saved                                                      |
|                                                                       |
|  +---------------------------------------+  +-----------------------+ |
|  |  [M]  Acme Corp                       |  |  Stage: [Interview v] | |
|  |  Staff Frontend Engineer  (serif)     |  |  [Open Posting ↗]     | |
|  |  Remote · $190k–$220k · via Ashby     |  |                       | |
|  |                                       |  |  FIT RUBRIC       88  | |
|  |  [ Overview | Activity | Documents ]  |  |  Role      ████░ 31/35| |
|  |                                       |  |  Level     ████░ 22/25| |
|  |  Role description, grounded summary,  |  |  Company   ████░ 21/25| |
|  |  tailored resume/cover letter docs,   |  |  Logistics █████ 14/15| |
|  |  or linked Gmail/Calendar activity…   |  |                       | |
|  |                                       |  |  Commute & Logistics  | |
|  +---------------------------------------+  +-----------------------+ |
|                                                (sticky right rail)    |
+-----------------------------------------------------------------------+
```

- **Left Main Column (~65%):** Role header (serif title, company, source) + segmented workspace tabs (`Overview`, `Activity`, `Documents`). Because Fit lives permanently in the sticky rail, the tab bar drops from 4 tabs to 3 and you can compare the posting or tailored resume against the Fit rubric simultaneously.
- **Sticky Right Rail (~320px):** Always-visible decision & action context — Stage selector (or Save/Skip actions if still in intake), external posting link, full **4-part Fit Rubric** visual breakdown + score, Dealbreakers, and Commute/Logistics summary.

### Mobile Layout (Segmented Sheet)

- Collapses cleanly into a single scrollable flow:
  1. Compact elevated Role Header card (title, company, Fit pill, Stage/Save action, Posting link).
  2. Tactile segmented control (`Overview` | `Fit` | `Activity` | `Documents`).
  3. Active panel content in clean layered cards.

---

## 5. Do / Don't Guardrails

| Do | Don't |
| --- | --- |
| Float crisp neutral cards over a softly accent-tinted frame | Apply strong background colors to content cards or reading surfaces |
| Reserve `backdrop-filter` glass for floating chrome (dock, modals, sticky bars) | Put frosted blur on every card or scrolling list row |
| Use soft ambient shadows + subtle borders on Tier 2 cards | Nest bordered cards inside bordered cards |
| Use numeric Fit pills in lists and full 4-part Fit visuals in Detail & New | Put SVG `ScoreRing` donuts and 5+ pill badges on every list row |
| Keep swipe feedback subtle and physical (edge glow + small pill + spring) | Use rotated uppercase Tinder-style stamps or thick colored borders |
| Use `SF Pro` + `New York` + `SF Mono` in sentence case | Mix uppercase tracked micro-labels or load heavy third-party fonts |
| Adapt layouts for desktop (split-pane intake, 2-column job detail) | Stretch a single narrow mobile column across a wide desktop viewport |
