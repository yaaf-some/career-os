# Visual System

This guide defines the visual language for Career OS: **Arc-style subtle tinting**, **Craft-style sans + serif typography**, and **balanced Apple/Craft tactility** across light and dark modes.

---

## 1. Color & Surface Architecture (Arc-Style Tinting)

The defining surface rule is **neutral content cards floating over a gently tinted frame**:

- **The Frame (tinted):** The app backdrop (`--bg-frame` / `--bg-sidebar`) and canvas (`--bg-canvas`) carry a subtle, low-saturation wash of the user's chosen accent color, computed via `color-mix(in oklab, var(--accent) <pct>, <neutral-base>)`.
  - Light mode: ~4–6% accent tint on the sidebar/frame, ~2–3% on the canvas.
  - Dark mode: ~6–8% accent tint on the deep charcoal/slate frame, ~3–4% on the canvas.
- **The Content (neutral):** Primary cards and sheets (`--bg-surface`) stay crisp and neutral (pure or near-pure white in light mode, clean elevated charcoal in dark mode) so job descriptions, emails, and status badges remain effortless to read.
- **Raised Controls (`--bg-raised`):** Subtle neutral or faintly tinted fills for secondary buttons, segmented tracks, and inset wells.
- **Single-Source Theming:** Every color token is defined once using CSS `light-dark(light, dark)` in `web/src/index.css` and exposed via Tailwind v4 `@theme inline` utilities. Feature code never uses raw hex, `rgb()`, or Tailwind palette utilities.

### User-Pickable Accent Presets

Users can pick their workspace accent in Settings (persisted locally and applied via `data-accent="..."` on `:root`). Instead of arbitrary hex pickers that break contrast, we provide a curated set of **5–6 accessible presets**, each tuned for both light and dark modes:

| Preset | Character | Usage |
| --- | --- | --- |
| **Cobalt / Indigo** *(default)* | Crisp Apple/Arc clarity | Primary CTAs, active nav, focus rings, frame tint |
| **Terracotta** | Warm editorial Craft | Primary CTAs, active nav, focus rings, frame tint |
| **Sage / Emerald** | Calm optimistic growth | Primary CTAs, active nav, focus rings, frame tint |
| **Plum / Iris** | Creative Arc warmth | Primary CTAs, active nav, focus rings, frame tint |
| **Graphite / Slate** | Ultra-quiet monochrome | Primary CTAs, active nav, focus rings, subtle neutral frame |

**Frozen values (owner approved the mockup, 2026-11-30; UI redesign PR 1).** `--accent` / `--accent-strong`, light then dark:

| Preset | Light | Dark |
| --- | --- | --- |
| Cobalt *(default)* | `#3a5ccc` / `#2f4fb8` | `#7d9bff` / `#9db4ff` |
| Terracotta | `#c85a32` / `#a8452a` | `#f0a585` / `#f0a585` |
| Sage | `#2f7d5b` / `#226548` | `#6fcf9f` / `#8ad9b0` |
| Plum | `#7a4cc2` / `#6a3db0` | `#b496f5` / `#c4abf7` |
| Graphite | `#4a5260` / `#3a414d` | `#a8b0bd` / `#c3c9d2` |

Frame tint 6% (light) / 8% (dark) over `#f2f1ee` / `#0f1013`; canvas tint 2.5% / 4% over `#fbfaf8` / `#15161a`, mixed in oklab. Surfaces `#ffffff` / `#1c1e23`, raised `#f3f2ef` / `#24262c`. Text `#1c1c1e`, `#55555c`, `#5f5f67` (light) and `#ececf0`, `#b3b6bd`, `#8e929b` (dark). `web/src/index.css` is the source of truth; `tokenContrast.test.ts` checks every preset.

**Accent Restraint Rules:**
- Every preset defines `--accent` (fills, rings, icons, frame tint), `--accent-strong` (4.5:1 text and primary buttons), `--accent-ink` (text on accent fill), and `--accent-soft` (tinted pills/highlights).
- **One primary accent action per viewport.** Accent marks the primary CTA, active navigation item, selection, links, and focus rings.
- **Semantic colors stay semantic.** Green (`--status-good`), amber (`--status-warn`), and red (`--status-bad`) communicate real status or match strength only — never decorative color. Stage hues appear only on stage markers.

---

## 2. Typography (Craft-Style Native Apple Stack)

We use the **Apple system font stack** exclusively — zero webfont downloads, instant first paint, and native rendering on macOS and iOS Safari PWA:

```css
--font-sans:  -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
--font-serif: "New York", "Iowan Old Style", Georgia, serif;
--font-mono:  ui-monospace, "SF Mono", Menlo, monospace;
```

### Type Roles & Hierarchy

| Role | Font | Size & Weight | Where Used |
| --- | --- | --- | --- |
| **Page & Role Title** | `--font-serif` | `1.5rem`–`1.75rem` (`text-2xl`), weight `400`–`500`, tight tracking (`-0.02em`) | Today greeting, page headers, Job Detail title, New card title |
| **Section & Card Heading** | `--font-sans` | `0.9375rem`–`1rem` (`text-sm`/`text-base`), weight `600`, tight tracking (`-0.01em`) | Card headers, modal titles, job titles inside list rows |
| **Body & Controls** | `--font-sans` | `0.875rem` (`text-sm`), weight `400`–`500`, comfortable line-height | Descriptions, buttons, inputs, navigation labels |
| **Metadata & Captions** | `--font-sans` | `0.75rem` (`text-xs`), weight `400`–`500`, `--text-muted` / `--text-secondary` | Company/location sublines, timestamps, helper copy |
| **Numbers, Scores & Keycaps** | `--font-mono` | `tabular-nums`, weight `500`–`600` | Fit score pills, counts, compensation figures, keyboard shortcut keycaps (`text-2xs`) |

**Typography Guardrails:**
- Sentence case everywhere (no `uppercase tracking-widest` labels or stamps).
- Form inputs enforce `font-size: max(1rem, 16px)` on viewports `< 768px` so iOS Safari never auto-zooms on focus.
- Keep reading widths comfortable (`60–72ch` for long-form job descriptions and cover letters).

---

## 3. Elevation, Borders & Frosted Glass (Balanced Tactile)

We aim for the **Craft / Things sweet spot**: tactile and layered, never flat-clinical and never cluttered with heavy glass everywhere.

### Surface Elevation Tiers

| Tier | Token / Surface | Styling | Used For |
| --- | --- | --- | --- |
| **0 — Frame** | `--bg-frame` / `--bg-sidebar` | Softly accent-tinted base, no shadow | Desktop sidebar & outer frame; mobile page backdrop |
| **1 — Canvas** | `--bg-canvas` | Elevated rounded desktop content pane with subtle ambient shadow + soft border | Desktop main content container |
| **2 — Card** | `--bg-surface` | Crisp neutral surface, soft 1px border (`--border-subtle`), gentle ambient shadow (`--shadow-card`) | Today briefing cards, Job Detail panels, New cards |
| **3 — Floating Chrome** | `--bg-glass` + `backdrop-filter: blur(18px) saturate(160%)` | Translucent frosted surface, crisp 1px specular border, floating shadow (`--shadow-floating`) | Mobile bottom pill dock, detached `+` button, sticky action bars, popovers, dialogs, sheets, toasts |

**Glass & Elevation Rules:**
- **Never nest cards inside cards.** Inside a Tier 2 card, use spacing, subtle `--border-hairline` dividers (`divide-y`), or `--bg-raised` inset wells — not bordered boxes inside boxes.
- **Reserve `backdrop-filter` for Tier 3 floating chrome only.** Avoid applying blur to scrolling list items or large full-page panels so iOS Safari stays 60fps.
- **Radii scale:** Generous, tactile corners on an explicit scale: `rounded-sm` (`6px` keycaps/badges), `rounded-md` (`10px` inputs/buttons/rows), `rounded-lg` (`16px` cards/sheets), `rounded-xl` (`22px` desktop framed canvas & modals), and `rounded-full` (pills, floating dock, detached buttons).

---

## 4. Motion & Micro-Interactions

Motion should feel **physical, immediate, and calm**:

- **Easing curves:**
  - `--ease-calm: cubic-bezier(0.22, 1, 0.36, 1)` — entrances, exits, layout shifts, sheet rises.
  - `--ease-spring: cubic-bezier(0.34, 1.35, 0.64, 1)` — tactile press feedback, tab pill glides, toggle switches, card snap-back.
- **Press feedback:** Interactive controls and cards respond immediately on `:active` with a subtle scale (`0.98`) and opacity/surface shift.
- **Swipe physics (mobile New queue):** Direct 1:1 finger tracking with subtle rotational tilt (`≤ 6deg`), progressive soft edge tinting (green/red) instead of loud stamps, and spring snap-back or smooth throw-out.
- **Reduced motion:** Every animated class defines a local `@media (prefers-reduced-motion: reduce)` fallback (crossfade or instant state change; no global kill switch).

---

## 5. Accessibility, Contrast & Technical Guardrails

- **Contrast (enforced by automated tests):** Every accent preset in light and dark mode must pass WCAG AA: `≥ 4.5:1` for primary/secondary/muted/accent text and `≥ 3:1` for control borders, focus rings, and non-text accent indicators.
- **Touch targets:** Under `@media (pointer: coarse)`, all interactive controls maintain a `44px` minimum hit target (`min-h-control` / `.hit-target`) without inflating compact desktop layouts.
- **CSP & Base UI:** Primitives live in `web/src/components/ui/` wrapped around `@base-ui/react` (`CSPProvider disableStyleElements`). No inline `<script>` or `<style>` elements; no HTML sinks for untrusted external job/email text.
- **Browser Baseline:** Baseline Newly Available features (`light-dark()`, `color-mix()`, `backdrop-filter`, `dvh`, `env(safe-area-inset-*)`) are allowed with graceful degradation and must work cleanly on **current iOS Safari (installed PWA)**.
