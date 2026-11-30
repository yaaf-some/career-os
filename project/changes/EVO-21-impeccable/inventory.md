# EVO-21 inventory: everything the web app has (2026-11-30)

Walked from `web/src/routes/router.tsx`, `web/src/features/*` and `web/src/components/*` on `main` at `c6438fc`. The frequency is the expected use for the owner's phone-first, "decide fast, act on few" routine (`PRODUCT.md`).

## Shell (every screen)

| Part | Where | Purpose | States |
|---|---|---|---|
| Desktop sidebar | `components/AppShell.tsx` | Brand, search (⌘K), quick add, 6 nav items (Jobs, Triage, Today, Files, Sources, Settings), status footer | Active item; local AI status dot |
| Phone header | `AppShell.tsx` | Brand, search, Sources shortcut, quick add | — |
| Phone tab bar | `AppShell.tsx` | 5 tabs: Jobs, Triage, Today, Files, Settings (Sources is in the header) | Active tab in accent |
| Alert banner | `components/AlertBanner.tsx` | Google disconnected / AI down, with Sign in and Settings | Shown on every page while the condition holds |
| Status footer | `components/StatusFooter.tsx` | Local AI and Google status, demo mode | ready / loading / down |
| Command palette | `components/CommandPalette.tsx`, `paletteTargets.ts` | Jump to jobs and pages, run commands | Empty, results, no match |
| Quick add | `components/QuickAddDialog.tsx` | Paste a job URL | Fetching, error, created |
| Google auth pill, sync panel | `GoogleAuthPill.tsx`, `GoogleSyncPanel.tsx` | Connect and sync Google | Connected, expired, syncing |
| Not found | `router.tsx` | Unknown route | — |

## Routes

| Route | Surface | Files | Used | Notes |
|---|---|---|---|---|
| `/` | **Jobs**, list | `features/jobs/JobsView.tsx`, `JobFilters.tsx`, `SavedViews.tsx`, `BulkBar.tsx`, `ConfirmDialog.tsx` | Weekly | The default landing page. 4 count tiles, search, filters, sort, select and bulk actions |
| `/tracker` | **Jobs**, board | `features/jobs/PipelineView.tsx`, `useBoardDrag.ts` | Weekly | Kanban by stage. Each card has a stage `<select>` and a follow-up date input. Nav highlights "Jobs" |
| `/triage` | **Triage** | `features/triage/*` (`TriageView`, `CardStack`, `TriageCard`, `ActionDock`, `TriageList`, `UndoHistory`, `QueueComplete`, swipe hooks) | **Daily, phone** | Deck or list mode; skip/save dock; swipe; J/K/X/S shortcuts; undo history; filters; queue-complete state |
| `/today` | **Today** | `features/today/*` (`TodayView`, `GoalCard`, `FollowUps`, `Momentum`, `Charts`) | Daily | 4 count tiles, weekly goal with a streak, follow-ups, needs a reply, ready to apply, waiting in triage, recently moved, small wins, applications per week chart, funnel |
| `/jobs/$jobId` | **Job page** | `features/job/JobPage.tsx` + tabs | Per job, desk | Header (monogram, title, score ring, stage select, posting link) and 4 tabs |
| ↳ Overview | | `job/overview/*` | | Fit breakdown, job description (fetch again, edit), tags, notes, details (edit), archive and delete |
| ↳ Fit | | `job/fit/FitTab.tsx` | | Fit analysis, grounded evidence, deep analysis |
| ↳ Activity | | `job/activity/*` | | Next step, reminder, email draft, threads, contacts, timeline |
| ↳ Documents | | `job/documents/*` | | Instructions, generate, versions, review, open in Docs |
| `/files` | **Files** | `features/files/*` | Setup, rarely | Google shortcuts, generated docs, profile docs (move to Docs, verify), targeting rules (read-only), project reports |
| `/sources` | **Sources** | `features/sources/*` | Setup, weekly | Boards and companies, scan all, filtered out by scans, saved searches |
| `/settings` | **Settings** | `features/settings/*` | Setup | One long page: appearance, scoring and search rules (targeting, skills, weights, import, rescore), local AI stats, job boards, Google, Drive folders, outside writes, commute, Linear, household |
| (gate) | Access gate, onboarding | `features/onboarding/AccessGate.tsx`, `OnboardingWizard.tsx` | Once per person | Steps: welcome → Google → folders → rules → docs → sources |

## Dialogs and overlays

Quick add, command palette, bulk confirm (`jobs/ConfirmDialog.tsx`), job filters sheet (`JobFilters.tsx`), source add/edit (`sources/SourceDialogs.tsx`), profile-doc move confirm (`files/profile-docs/dialogs.tsx`), Google write confirms (doc creation, email draft, calendar event), triage undo history, toasts (`ui/Toast.tsx`), confetti (`ui/Confetti.tsx`, used by `today/GoalCard.tsx`, `triage/QueueComplete.tsx`, `job/documents/DocumentsTab.tsx`).

## Primitives (`components/ui/`, 26)

Badge, Button (+ `ButtonLink`, `buttonClass`), Confetti, Dialog, Empty, Input, Kbd, Meter, Monogram, Notice, PageHeader, PaperSheet, Popover, ScoreRing, SegmentedControl, Select, Separator, Sheet, Skeleton, SourceLine, StageBadge, StatTile, Switch, Tabs, Toast, Tooltip.

## Cross-cutting states

Loading (skeletons), empty (per section), error (notice), offline or AI down (banner and footer), Google disconnected (banner on every page), demo mode, density (comfortable/compact), theme (light/dark/system), coarse pointer (44px floor), reduced motion.

## PWA chrome

`web/index.html` theme-color metas, `web/public/manifest.webmanifest`, icons from `e2e/make-icons.mjs`, boot script `web/public/boot.js` (theme before paint).
