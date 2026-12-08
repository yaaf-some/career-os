# Career OS — UI/UX Design Guidelines

**Status:** Living design direction (established 2026-11-30).
**Supersedes:** Previous design tokens flat-hairline / Linear-monochrome design direction.
**Terminology:** Agreed 2026-11-30 (see [§ Terminology](#terminology) below and [docs/glossary.md](../glossary.md)).

---

## North Star

Career OS is a personal, single-user job-search operating system used every day on **iPhone (installed PWA)** and **Mac (desktop browser)**.

Its design direction is **Tactile Consumer-Polished — inspired by Apple, Craft, and Arc**:

- **Craft's warmth and reading comfort:** Generous breathing room, soft layered cards, and a refined sans + serif typographic pairing that makes reading job descriptions and writing applications feel calm rather than clinical.
- **Arc's personal framing:** Crisp, neutral content cards floating over a softly tinted canvas and sidebar, driven by a user-pickable accent color so the workspace feels distinctly yours.
- **Apple's native tactility:** Balanced ambient elevation, frosted glass reserved strictly for floating chrome, springy micro-interactions, and mobile-native ergonomics first.

### Why We Moved Away from the Previous Direction

| Previous Setup (Replaced) | New Direction |
| --- | --- |
| Flat 1px hairlines, zero card elevation, rigid Linear monochrome | Soft ambient card elevation, layered surfaces, balanced Craft/Things depth |
| Split identity: warm editorial light mode + cold Linear dark mode + Tinder-style swipe stamps | One unified tactile visual language across light, dark, desktop, and mobile |
| 6 flat top-level routes (`Jobs` as home, `Sources` evicted on mobile) | Today-first **3+1** architecture (`Today`, `New`, `Saved`, plus secondary `Profile / Sources / Settings`) |
| Heavy 4-box KPI tiles and noisy rows (`Monogram` + 5–6 badges + `ScoreRing` donut) | Compact status strips, calm 2-line rows, subtle numeric fit pills; rich breakdown reserved for focused evaluation |
| Narrow single-column `760px` Job Detail with 4 tabs | Two-column desktop workspace with sticky right rail; clean segmented sheet on mobile |

---

## Document Map

1. **[Visual System](visual-system.md)** — Color & Arc-style surface tinting, pickable accent presets, Apple system typography (`SF Pro` + `New York` + `SF Mono`), elevation & frosted glass rules, spring motion, and accessibility/PWA guardrails.
2. **[Navigation & Shell](navigation-and-shell.md)** — Today-first 3+1 information architecture, Arc-framed desktop sidebar + rounded canvas, mobile floating frosted 4-tab pill dock + detached quick-add, and touch/keyboard ergonomics.
3. **[Views & Interaction Patterns](views-and-patterns.md)** — Detailed UX/UI specifications for **Today**, the adaptive **New** queue, **Saved & Pipeline**, and **Job Detail**, plus component density rules and Do/Don't guardrails.

---

## Core Design Principles

1. **Mobile-native first, desktop-expansive second.** Every workflow must feel effortless one-handed on an iPhone PWA — then expand purposefully on Mac (split panes, two-column detail, keyboard shortcuts) rather than stretching a narrow mobile column.
2. **Calm hierarchy over dashboard noise.** Show what needs action *right now*. Hide secondary metadata, dense tags, and full rubric breakdowns until you are inspecting a single role.
3. **Tactile without gimmickry.** Depth, translucency, and springs exist to clarify spatial relationships and make interactions feel responsive — never for decorative flair or dating-app theatrics.
4. **Neutral content, tinted frame.** Let the Arc-tinted canvas and sidebar carry personality while keeping content cards neutral, legible, and high-contrast so text and status signals always win.
5. **Accessible and fast by construction.** Strict WCAG contrast (`4.5:1` text, `3:1` controls/accents) across every accent preset in both light and dark modes, `44px` touch targets on coarse pointers, per-rule `prefers-reduced-motion`, and strict CSP compliance.

---

## Terminology

Agreed with the owner on 2026-11-30. UI copy, routes and specs use these words; [docs/glossary.md](../glossary.md) defines them.

| Concept | UI word | Notes |
| --- | --- | --- |
| Home | **Today** | Route `/`. |
| Queue of newly found jobs | **New** | Was "Triage". Tab "New", page title "New jobs", route `/new` (`/triage` redirects). |
| The collection tab | **Saved** | Route `/saved`; lists every job, as the Jobs list does today. Views are **List** and **Board**; the **pipeline** is the jobs that have a stage. One item is a **job**, never a "role". Job Detail stays at `/jobs/$jobId`. |
| Verdicts in New | **Save** / **Skip** | Save puts a job in the Jobs stage. The API's `shortlisted` stays internal. |
| Stages | **Jobs, Applied, Screen, Interview, Offer**, plus **Archived** | One word each. "Jobs" is the first stage (API `saved`); the others match the API. No "Recruiter screen", "Interviewing" or "Found". |
| Match score | **Fit** | Shown as a number ("Fit 88"). |
| Fit parts | **Role, Level, Company, Logistics** | Short labels everywhere; Settings keeps longer hints. **Company** replaces Vibe/Culture: culture plus researched company signals from the Company scout agent (cut). |
| Hard filter | **Dealbreaker** | Unchanged. |
| Profile sources | **Profile** | Was "Files": master resume, profile Docs, project digests. |
| Job sources | **Sources** | Unchanged. |
| Secondary group | **More** | Mobile tab for Profile, Sources, Settings. The desktop sidebar uses a divider, no heading. |
