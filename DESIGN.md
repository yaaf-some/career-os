---
name: career-os
description: A calm, private job-search OS. Phone for the queue, desk for depth.
---

<!--
  Token values are deliberately NOT copied into this file. The single source of
  truth is web/src/index.css (every colour is one light-dark() pair there), and
  the binding rules are the "UI Design Contract" in AGENTS.md, enforced by
  web/src/__tests__/uiContract.test.ts and tokenContrast.test.ts.
  This file names the tokens and says how to use them. If it ever disagrees with
  index.css or AGENTS.md, those win.
  Status: a record of the incumbent EVO-12 world, written before the EVO-21
  refine-or-redesign decision. A redesign replaces this file.
-->

# Design System: career-os

## Overview

**Creative North Star: "The Quiet Desk"** (a name proposed in EVO-21 for the incumbent EVO-12 world; not confirmed by the owner)

A working surface for one person: warm paper in daylight, a dark monochrome desk at night. The interface stays out of the way so the next decision on a job is the loudest thing on screen. It is dense where scanning matters (lists, the tracker) and roomy where reading matters (the job page, documents). Colour is almost absent. When it appears, it means something: a status, a pipeline stage, focus, or the one primary action.

It is not a dashboard of tinted tiles and not a glossy SaaS landing page. (The owner has since made gamification a product commitment, see PRODUCT.md; the world chosen in EVO-21 will define how it looks.)

**Key characteristics**
- Two first-class themes from one token set: **Refined Warm Paper** (light) and **Linear Monochrome with a warm terracotta accent** (dark).
- Flat sheets on a canvas, one hairline per sheet, divided rows inside.
- System sans for everything except page and job titles, which use the system serif.
- A 4/8px grid, three radii, and a 44px touch floor on coarse pointers.

## Colors

All values live in `web/src/index.css` as `light-dark(light, dark)`. Use them through the Tailwind utilities that `@theme inline` maps.

| Role | Tokens → utilities | Use |
|---|---|---|
| Surfaces | `--bg-canvas`, `--bg-surface`, `--bg-raised`, `--bg-sidebar`, `--bg-backdrop` → `bg-canvas`, `bg-surface`, `bg-raised`, `bg-sidebar`, `bg-backdrop` | Canvas behind, sheets on it, raised for selected or hovered rows, backdrop only under top-layer UI |
| Lines | `--border-hairline`, `--border-control` → `border-hairline`, `border-control` | Hairlines divide (decorative); control borders outline inputs at 3:1 |
| Text | `--text-primary`, `--text-secondary`, `--text-muted` → `text-primary`, `text-secondary`, `text-muted` | All at 4.5:1 or better on every surface |
| Accent | `--accent`, `--accent-strong`, `--accent-ink`, `--accent-soft` | `accent-strong` for accent text and the primary button; `accent` for fills, focus rings and icons. Accent marks only the one primary action, the current nav item, selection, focus and links |
| Status | `--status-good`, `--status-warn`, `--status-bad` (and `-soft`) | Real status only |
| Stages | `--stage-new` … `--stage-archived` | Only on stage markers |
| Fit | `--fit-role`, `--fit-level`, `--fit-vibe`, `--fit-logistics` | Fit-score segments (EVO-11 replaces these) |
| Company hues | `--hue-1` … `--hue-8` | Monogram initials only (decorative, `aria-hidden`) |

## Typography

- **Families:** `--font-sans` (the system UI stack), `--font-serif` (New York / Iowan Old Style; only for page and job titles), `--font-mono`.
- **Sizes per view:** at most three, in rem. `text-2xl` (titles, serif), `text-sm` (body and headings), `text-xs` (meta).
- **Named exceptions:** `text-2xs` for keycaps and tab-bar labels; the score figure; 16px fields on iOS; the triage verdict dock and swipe stamps (until EVO-13).
- **Style:** weights 400 and 500 only, sentence-case labels, and no uppercase tracked eyebrows.

## Layout

- A 4/8px grid with whole spacing steps only. Rows use `py-row`; controls use `min-h-control` / `min-h-control-sm`, never a per-call height.
- Two densities: comfortable (default) and compact. Compact tightens rows and controls but stays on the grid, and keeps 44px targets under a coarse pointer.
- Desktop has a sidebar shell with a command palette and a status footer. The phone is an installed PWA with a bottom tab bar, safe-area insets and swipe in Triage.
- Text containers use `min-h-*`, never fixed heights.

## Elevation & Depth

Flat. Depth comes from tonal layers (canvas → surface → raised), not shadows. Only top-layer UI (dialog, sheet, popover, tooltip, toast) gets `shadow-overlay`, and only inside `components/ui/`.

## Shapes

Three radii, `rounded-sm` (4px), `rounded-md` (8px) and `rounded-lg` (12px), plus `rounded-full` for pills and rings. There is one hairline per sheet and no nested bordered cards; use `divide-y divide-hairline` rows inside a sheet. Icons are Lucide at a single 1.5 stroke.

## Components

Primitives live in `web/src/components/ui/` and are built on `@base-ui/react` where Base UI has the part. Feature code never imports Base UI directly.

- **Button / ButtonLink / `buttonClass()`:** primary (filled `accent-strong`, one per viewport), secondary, ghost and icon. Icon-only buttons need `aria-label`.
- **Input, Select, Switch, SegmentedControl, Tabs:** heights from the control tokens; `border-control` outlines.
- **PaperSheet:** the flat sheet. **PageHeader:** the serif title and actions.
- **Badge, StageBadge, Meter, ScoreRing, StatTile, Monogram:** small data marks. Stage colour appears only on stage markers.
- **Dialog, Sheet, Popover, Tooltip, Toast:** top-layer UI, the only things with a shadow.
- **Notice, Empty, Skeleton:** states. **SourceLine:** only where the data really has a source. **Kbd:** keycaps.

## Do's and Don'ts

- **Do** use token utilities (`bg-surface`, `text-muted`, `border-hairline`). Inline `style` may reference `var(--…)`.
- **Do** give every core action a keyboard path, and respect `prefers-reduced-motion` per rule.
- **Do** show sources and confirmations; trust should be visible.
- **Don't** use raw hex or `rgb()`, Tailwind palette colours, or `-[var(--…)]` classes in `.ts`/`.tsx`.
- **Don't** use `.5` spacing steps, `[Npx]` spacing, extra radii, or shadows outside top-layer UI.
- **Don't** use colour as decoration: no hue tiles, tinted stat tiles, gradients or glows.
- **Do** follow PRODUCT.md's game rules (EVO-21 round 2): reward decisions and quality steps, never volume or luck; streaks allow rest days; celebrations are short and turn into a static stamp under reduced motion.
