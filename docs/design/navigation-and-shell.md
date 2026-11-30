# Navigation & Shell

Career OS is organized around a **Today-first 3+1 architecture** delivered inside an **Arc-framed desktop shell** and a **floating frosted mobile dock**.

---

## 1. Information Architecture (Today-First 3+1)

Instead of six equal-weight tabs that compete for attention, navigation mirrors the natural rhythm of a job search:

### Primary Daily Modes (3)

1. **Today (`/`) — Home:** Your daily briefing and action stream. Shows what needs attention right now (due follow-ups, unread recruiter replies, jobs waiting in New, upcoming interviews) without making you hunt across tabs.
2. **New (`/new`):** Focused review of newly found jobs so you can quickly decide what enters your pipeline and what gets dismissed.
3. **Saved (`/saved`, with List & Board views):** Every job in one searchable library, plus the application pipeline (Jobs → Applied → Screen → Interview → Offer).

### Secondary Workspace Utilities (+1)

4. **More (Profile, Sources, Settings):**
   - **Profile:** Master resume/profile Docs, project digests, and Drive shortcuts.
   - **Sources:** ATS boards, search presets, scan status, and manual scan triggers.
   - **Settings:** Accent & theme preferences, Google connections, targeting rules, and household management.

> **Why 3+1?** Daily work happens in 3 places. Moving `Profile`, `Sources`, and `Settings` into a secondary group keeps the top level calm and eliminates the mobile problem where `Sources` had to be evicted into a tiny header icon.

---

## 2. Desktop Shell (Arc-Framed)

On desktop (`md:` / `≥ 768px`), the app adopts an **Arc-style framed layout**:

```text
+-----------------------------------------------------------------------+
|  [Tinted Frame / Sidebar]       |  [Elevated Rounded Content Canvas]  |
|                                 |                                     |
|  Career OS           [⌘K]  [+]  |   Good morning                      |
|                                 |   2 follow-ups · 1 email · 8 new    |
|  ● Today                        |                                     |
|  ○ New                    12    |   +-------------------------------+ |
|  ○ Saved                        |   |  Up next card (neutral white) | |
|                                 |   +-------------------------------+ |
|  ─────────────────────────────  |                                     |
|  WORKSPACE                      |   +------------------+ +----------+ |
|  ○ Profile                      |   | Action stream    | | Agenda & | |
|  ○ Sources                      |   |                  | | Momentum | |
|  ○ Settings                     |   +------------------+ +----------+ |
|                                 |                                     |
|  [Status: AI · Google sync]     |                                     |
+-----------------------------------------------------------------------+
```

**Key Desktop Details:**
- **Outer Frame:** The viewport background uses `--bg-frame` (softly accent-tinted). The sidebar (`232px`–`248px`) sits directly on this frame with no heavy divider wall.
- **Content Canvas:** The main workspace sits inside a slightly elevated rounded container (`rounded-xl`, `m-2`–`m-3` inset from the tinted frame) using `--bg-canvas`, with a soft ambient shadow and subtle 1px border.
- **Sidebar Hierarchy:**
  - Top bar: App title + compact **Command Palette (`⌘K`)** and **Quick Add (`+`)** buttons.
  - Primary group: `Today`, `New` (with subtle live count badge when non-zero), `Saved`. Active item gets a crisp floating `--bg-surface` pill with soft shadow and accent icon.
  - Subtle divider → Secondary group: `Profile`, `Sources`, `Settings` (quieter visual weight).
  - Footer: Quiet status indicator for Local AI and Google sync health (never noisy unless degraded).
- **Content Width:** Views are no longer artificially crushed into a single narrow column. Full-width grids and two-column layouts scale comfortably up to `max-w-6xl` (`1152px`), while long-form reading columns stay comfortably bounded.

---

## 3. Mobile Shell (iPhone PWA Floating Frosted Dock)

On mobile (`< 768px`), the app feels like a **native iOS app**:

```text
+-----------------------------------+
|  [Safe area top]                  |
|  Career OS                   [🔍] |  ← minimal top bar (search only)
|                                   |
|  Good morning                     |
|  2 follow-ups · 1 email           |
|                                   |
|  +-----------------------------+  |
|  |  Layered neutral card       |  |
|  +-----------------------------+  |
|                                   |
|  +-----------------------------+  |
|  |  Layered neutral card       |  |
|  +-----------------------------+  |
|                                   |
|  (  Today | New | Saved | More ) (+)   ← floating frosted glass dock
|  [Safe area bottom / home bar]    |
+-----------------------------------+
```

**Key Mobile Details:**
- **Minimal Top Header:** Just the subtle brand/view title and a Search / Command Palette trigger (`44×44px`). No clutter of 3–4 competing icons.
- **Floating Frosted Pill Dock:**
  - Positioned above `env(safe-area-inset-bottom)` with generous side margins.
  - Uses Tier 3 frosted glass (`--bg-glass` + `backdrop-filter: blur(18px) saturate(160%)` + `--shadow-floating`), `rounded-full`.
  - Contains **4 balanced tabs:** `Today`, `New`, `Saved`, and `More` (opens a clean tactile sheet or hub for `Profile`, `Sources`, and `Settings`).
  - Active tab shows a smooth spring-animated tinted pill highlight behind the icon + label.
- **Detached Quick-Add Button (`+`):**
  - A circular `48–52px` frosted or accent floating button sitting beside the right edge of the pill dock (mirroring modern iOS floating action patterns), giving one-thumb access to Quick Add a job URL from anywhere.
- **Scroll Clearance:** Main content includes bottom padding equal to the floating dock height + safe area so the last item is never obscured.

---

## 4. Global Overlays & Keyboard Navigation

- **Command Palette (`⌘K` / `Ctrl+K`):** Accessible from desktop sidebar, mobile search button, or keyboard. Jumps to any job, route, saved view, or quick action (`Add job`, `Sync Google`, `Run scan`, `Switch theme/accent`).
- **Quick Add Dialog:** Lightweight frosted modal/sheet to paste a job URL or add a role manually.
- **Alerts & Sync Status:** Only surface a top banner when something genuinely requires action (e.g., Google token expired, AI unavailable during an explicit action). Routine sync status stays quiet in the sidebar footer / Settings.
