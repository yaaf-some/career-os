# EVO-12 unslop audit and direction (phase 1, no edits)

**Verdict: polish mode.** The base is designed (one token file, flat sheets, no emoji, no greetings, no exclamation marks, no glows, system type). What is left is colour in the chrome, controls built by hand, and drift from the UI contract. The direction therefore comes from EVO-12's tokens: no new palette, family or visual.
Screens were read from code (`web/src`, paths below are relative to it). No renders, screenshots, snapshot or story scripts, installs or image generation. Contrast ratios are computed from the token hex values.

## Signs

### Spacing and density
- S1 Compact density barely works. `--row-py` reaches only `InsetRow`, which nothing renders. `--control-min-h` reaches only `Button`/`Input`, and 67 `min-h-11` lines in 22 files override it (`features/job/overview/DetailsCard.tsx:35,96`, `features/job/fit/FitTab.tsx:53,178`).
- S2 Heights `h-8`, `h-9`, `h-10`, `h-11`, `h-12`, `h-14` and their `min-h-*` forms are mixed. `components/ui/Select.tsx:40` is fixed at `h-9`; `Button` icon is `min-h-9` (`components/ui/Button.tsx:24`).
- S3 Sibling sheets and pages use different rhythm: `p-4`/`p-5`, `space-y-3/4/5/6` (`features/job/JobPage.tsx:102,149`, `features/sources/SourcesView.tsx:33`, `features/settings/SettingsView.tsx:25`).

### Colour
- C1 Company-hue or kind-hue gradients on headers: `features/triage/TriageCard.tsx:184`, `features/job/JobPage.tsx:103`, `features/job/activity/parts.tsx:41`.
- C2 Hue tiles where the hue means nothing: `features/files/GoogleShortcuts.tsx:20-55,78-81` (5 hues), `features/files/profile-docs/DocumentCard.tsx:26-31,106-112`, `profile-docs/RulesCard.tsx:8-11,67-72`, hashed tag fills `features/job/overview/TagsNotesCards.tsx:52`.
- C3 Status and stage tokens used as decoration: meta chips (Posted = "applied" blue, Found = "interview" purple, `features/triage/TriageCard.tsx:202-215`); cover-letter icon in "good" green (`features/job/documents/VersionPanel.tsx:159`).
- C4 Tinted stat tiles with coloured numbers: `components/ui/StatTile.tsx:25-33`, four colours at `features/settings/rules/RescorePanel.tsx:39-42`, also `features/triage/QueueComplete.tsx:41-42`.
- C5 Accent everywhere: whole sheets in `bg-accent-soft` (`FitTab.tsx:87`, `ProfileDocsPanel.tsx:115`, `VersionPanel.tsx:164`); soft-filled links (`GeneratedDocsPanel.tsx:54`, `SearchPresets.tsx:102`, `InstructionFields.tsx:60`); `brand` badges on every row (`SourceCard.tsx:47`, `DocumentCard.tsx:122`, `RulesCard.tsx:82`).
- C6 Under 4.5:1 in light: "Closed" stage badge 3.94, saved stage badge 4.29, pay chip 4.45, low-score pill 3.99 (dark 4.32) (`features/triage/TriageList.tsx:125`), monogram initials 4.05-4.29 on 4 of 8 hues (decorative, `aria-hidden`). `__tests__/tokenContrast.test.ts` checks no tinted background.

### Icons
- I1 Sizes 12, 14, 16, 18, 20 and 32px; strokes 2, 2.5, 3 (86 lines, 40 files; `components/AppShell.tsx:198`, `features/triage/ActionDock.tsx:81`).
- I2 Decorative or wrong icons: `MapPin` for "Found 3d ago" (`TriageCard.tsx:213`); kind tiles in C2; `PartyPopper` medallion (`QueueComplete.tsx:23-28`).

### Copy
- T1 Title Case and jargon: "Open Tailored Resume Doc" (`VersionPanel.tsx:153,158`), "Profile Loaded", "Fallback Summary", "Drive Folder Unset" (`ProfileDocsPanel.tsx:92-97`), "Sync Project Docs" (`ProjectReports.tsx:46`), "Grounded Evidence", "Deep Analysis (Blocks A–G)" (`FitTab.tsx:170`).
- T2 Filler and noise: "Nice work." (`QueueComplete.tsx:35`, `features/today/GoalCard.tsx:153`); a toast repeating the segment just tapped (`settings/appearance/AppearanceSection.tsx:31`); "Your files" while nav says "Files" (`FilesView.tsx:10`).
- T3 "Checking LA commute…" hard-codes one user's area in a public repo (`components/CommuteBadge.tsx:129`).

### Type
- Y1 Breaks contract rule 4 (3 sizes per view): Triage and Files each use about 6; the job page is also over. No test checks this.
- Y2 `text-3xl` and `text-xl` are outside EVO-12's own scale (`components/ui/PageHeader.tsx:15`, `Empty.tsx:22`, `TriageCard.tsx:188`). `ScoreRing.tsx:40` sets a computed px size.
- Y3 `font-semibold`/`bold` on 39 lines in 26 files. Uppercase tracked labels at `TriageCard.tsx:112,228`.
- Y4 Serif on 28 lines in 24 files, including dialog, card, empty-state and verdict text. It should mean "title".

### Details, accessibility and motion
- D1 **Defect:** job tabs set `outline-none` with no `focus-visible` style, so keyboard focus is invisible (`components/ui/Tabs.tsx:39`).
- D2 `SegmentedControl` is `role="radiogroup"` without arrow keys or roving focus (`components/ui/SegmentedControl.tsx:24-56`). The selected segment's fill is white on near-white (about 1.06:1); only the text shade really marks it.
- D3 Nested bordered cards (rule 5): `VersionPanel.tsx:25,102`, `TagsNotesCards.tsx:115`, `InstructionFields.tsx:84`, `components/GoogleSyncPanel.tsx:20`, `FitTab.tsx:218`. The test only sees nesting inside one component's JSX tree.
- D4 Buttons and links built outside `ui/`: `TriageView.tsx:36,455`, `ActionDock.tsx:5-9`, `TriageList.tsx:10`, `UndoHistory.tsx:35,70`, `SourceCard.tsx:13`, `JobPage.tsx:89`, `GeneratedDocsPanel.tsx:54`, `SearchPresets.tsx:102`, `DocumentCard.tsx:65`.
- D5 Several primaries per viewport: a filled "Open in Google Docs" on each linked doc (`DocumentCard.tsx:65`) beside "Move all" (`ProfileDocsPanel.tsx:156`). The job page can show header Save plus a tab primary.
- D6 Radius: `Button` md and `Input` use the 12px card radius, `Select` and sm buttons 8px; segmented inner equals outer. 49 `rounded-full` uses.
- D7 Hand-made field with a hairline (not 3:1 control) border (`components/DescriptionSection.tsx:71`). `.paper-floating` shadow on non-top-layer UI (`TriageCard.tsx:174`, the list's sticky bar `TriageView.tsx:395`, rules save bar `RulesSection.tsx:172`).
- D8 One score drawn four ways: `ScoreRing`, `FitHorizon`, `TriageCard` 2x2 bars, list pill. Job header and Overview repeat the number.
- M1 `animate-spin`/`animate-pulse` without `motion-safe` on 10 lines (`ui/Skeleton.tsx:7`, `SourcesView.tsx:52`). `transition-all` (`ui/Meter.tsx:43`); width transition (`TriageView.tsx:321`).

## Direction
- **Product.** A private job-search desk for one household: find postings, decide, and write applications only from your own files.
- **Character.** Calm, exact, accountable.
- **World.** A paper case file with margin notes (light); the same file under a monochrome reading lamp (dark). Tokens unchanged.
- **Moments.** (1) The fit bar, the only multi-hue object; each hue is a rubric part (parts become a data array so EVO-11 swaps them). (2) The company monogram, the only identity hue.
- **Signature: the source line.** One muted mono line saying where a fact came from, from data already on screen: `greenhouse · found 3d ago` on a job, `profile/experience.md → Section` on evidence, a board's last scan. One `ui/SourceLine` primitive, no new data, never on anything without a real source. It makes the zero-fabrication rule visible.
- **Where colour appears.** Terracotta (blue in dark): the one primary, current nav, selection, focus, links. Green/amber/red: real status only. Stage hues: stage badges only. Everything else is neutral ink on paper.

## Passes (unslop order; each cites a Modern Web Guidance guide retrieved in this phase)
1. **Spacing and density** (`form-factor-adaptation`, not on the EVO-12 list). `index.css` control tokens get a 44px floor under `@media (pointer: coarse)`; `Button`, `Input`, `Select`, tabs and segments use them; remove per-call height overrides; wire `py-row` into shared rows; one page gap and sheet padding. Files: `index.css`, `ui/*`, about 40 feature files. About 160 lines.
2. **Colour** (`color`). Remove gradients; neutral kind icons and tags; neutral chips (colour only for dealbreaker and missing data); `StatTile` neutral with a small status dot; drop soft sheets and `brand` badges; fix C6 with neutral badge text plus a stage dot, and add tinted pairs to the contrast test. Files: `ui/{Badge,StatTile,StageBadge,Monogram}`, `lib/stages.ts`, Triage card/list, job header, Fit, Documents, Files, Sources. About 18 files, 130 lines.
3. **Icons** (`icons`). lucide stays, 16px (18px nav), stroke 1.5, set once by a CSS rule; delete decorative tiles and the wrong pin. Do **not** adopt the guide's mask-image `data:` URI engine: our CSP `img-src 'self'` would block it. About 40 files, 90 lines.
4. **Copy** (`content-first-noise-reduction`). Fix T1-T3 in sentence case ("Open resume", "Profile loaded", "Checking commute…"); title "Files"; drop the theme toast and praise. About 10 files, 35 lines, plus strings in 4 unit tests and 2 old e2e specs.
5. **Type** (`typography`). System families stay. `text-2xl` serif for the page or job title only; `text-sm` body; `text-xs` meta; `rem` in `ScoreRing`; weights 400/500; sentence-case labels. About 35 files, 80 lines.
6. **Layout** (`content-first-noise-reduction`). Order and shell unchanged. Only: Google shortcuts become rows in one sheet (no five-tile grid with an orphan); each profile doc has one quiet action row. 2-3 files, 60 lines.
7. **Details** (`accessibility`, `tabs`, `natural-interactions`). Focus ring on tabs (D1); segmented control on Base UI radio/toggle group with a visible selected state; `ButtonLink`/`buttonVariants` in `ui/` replacing D4; one primary per view; flatten D3; controls 8px, inner segment 4px; `Textarea` in the description editor; move sticky-bar and card elevation into `ui/` or drop it; add `SourceLine`; extend the contract test (height overrides, off-scale sizes, `outline-none` without a ring). About 25 files, 220 lines.
8. **Visuals: no change.** No images, generated or otherwise. The moments already exist in code.
9. **Motion** (`motion`). `motion-safe:` or a nested reduced-motion rule for spinners and skeletons; name transitions in `Meter`/`UsageBar`. About 12 files, 20 lines.

**Estimate:** about 55-65 unique source files, 700-850 changed lines, plus about 100-150 lines of tests. Pass 1 is the broadest. D1 should be fixed even if the rest is declined.

## Leave alone
- Tokens, accent split, themes, system fonts, nav items and order, section order, `UntrustedMarkdown` behaviour, `.env` variable names in setup hints (the user is the operator).
- **Being removed by the local-only AI decision (`project/evolution.md`):** `UsageBar` (nothing renders it), AI rows in `StatusFooter` ("Auto AI · Live"), `AiRoutingSection` (raw `prefer_claude` in its toast, mixed-provider meter), Fit/Documents tier pickers, bridge-offline banner, AI `Sparkles`. Only shared-primitive changes reach them (M1 `UsageBar` line optional).
- **EVO-11:** `--fit-*`, rubric parts, merging the four score drawings (D8).
- **EVO-13:** deck, swipe stamps, `--ease-spring`, ActionDock verdict styling, progress bar, confetti and the completion screen's structure. Only shared fixes reach them.
- **EVO-14/15:** Jobs, Pipeline, Activity layout, Documents tab and Studio flow. Today and Jobs inherit primitive changes; no screen-specific work.
- No new `style` props. Existing React `style` props are set through CSSOM; they are not shown to break the CSP, so no refactor without a report-only violation.

## Conflicts for the owner (default: keep the EVO-12 decision)
1. **Dark accent `#60a5fa`.** unslop wants one world; light is terracotta on paper, dark a stock blue. Option: a warm dark accent later. Default: keep blue.
2. **Warm light surfaces.** unslop wants near-grey app surfaces. Warm Paper is approved. Default: keep.
3. **Compact vs touch targets.** A 44px coarse-pointer floor means compact tightens only rows on iPhone, controls only with a fine pointer. This also enlarges today's 32px `sm` buttons on touch. Default: apply the floor.
4. **"At most 3 sizes" vs keycaps and tab-bar labels (`text-2xs`), the large score figure and iOS 16px inputs.** Proposal: 3 content sizes, with keycaps, tab bar, score figure and inputs named as exceptions in `AGENTS.md`. Needs approval.
5. **Shared primitives reach unlisted screens** (`StatTile`, badges, sizes on Today and Jobs). Default: accept; those screens get rebuilt anyway.

Phase 2 also needs the manual light/dark desktop and installed-iPhone checklist from `plan.md`; nothing here was checked visually. CSP stays as is: no fonts, CDNs, assets or inline scripts. The only new CSS feature is the `pointer: coarse` media query.
