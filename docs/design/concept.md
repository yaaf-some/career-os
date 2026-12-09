# Concept: the rebuilt app

**Status: superseded on 2026-12-09.** The owner moved to a different flow and look; see [handoff.md](handoff.md) and the top section of [rebuild-goal.md](rebuild-goal.md). This page is kept for its reasoning, not as a plan. Evidence and sources: [../research/2026-12-design-discovery.md](../research/2026-12-design-discovery.md). Product rules: [README.md](README.md), [../adr/ADR-020-automation-first-ai-second.md](../adr/ADR-020-automation-first-ai-second.md), [../adr/ADR-022-evidence-before-claims.md](../adr/ADR-022-evidence-before-claims.md).

**Decided (2026-12-09):** a complete ground-up rebuild; phone first (installed iOS PWA), tablet second, desktop third.

## The idea in one sentence
A pocket decision tool: every day it tells you the few things that need you, lets you clear new postings in seconds with the reasons in front of you, and never claims, sends or submits anything on its own.

## Principles (new, on top of the brief)
1. **Today is the only place that asks for attention.** No badges elsewhere, no push by default.
2. **Decide in seconds, read when you choose to.** Two levels: the card, then the full explanation.
3. **Every claim has a receipt.** A score shows reasons quoted from the posting; a draft shows the fact behind each sentence.
4. **Undo, never confirm.** Everything reversible except deleting data.
5. **A visible button is the path; a gesture is a shortcut.**
6. **Ends are real.** "All clear" is a designed state, not an empty one.
7. **Never a rejection count.** Small honest wins only.

## Structure
**Four tabs on the phone** (text labels, no overflow): **Today · Triage · Pipeline · Drafts.** Everything else lives behind one **You** sheet (avatar, top right): Profile and facts, Sources, Usage, Settings. Tablet: list and detail side by side, same four destinations. Desktop: three panes and keyboard shortcuts, nothing the phone cannot do.

## The screens

### 1. Today
Three stacked groups, in this order, each one line per item (fixed slots: what, who, why now):
- **Decide:** new postings waiting (count and a "start" button), drafts awaiting review.
- **Do:** follow-ups due, interviews coming, applications to submit by hand.
- **Waiting:** quiet applications and flagged-for-later postings resurfacing, with the reason ("you flagged this Tuesday").
Ordered by what is about to go wrong. Top of the screen: one **five-minute session** button that walks the due items. End state: "All clear. Next scan 06:00." No streaks, no tallies of rejections; a session ends with "6 reviewed, 2 kept, 1 draft ready".

### 2. Triage (the heart)
One posting at a time, big and calm. The card, top to bottom: title (serif) and company; role-family chip; **fit band** (Strong, Maybe, Weak) as shape plus label plus lightness step, never colour alone and never a decimal; the **top two reasons** (each a short phrase quoted from the posting, tappable) and the **top gap**; location and pay as plain facts (travel is information only, per ADR-021); a freshness chip ("posted 3 days ago", "reposted twice") with its reason.
- **Bottom bar, thumb zone:** Skip · Look closer · Keep. Always visible; always the primary path.
- **Swipe** is an accelerator: right Keep, left Skip, tracking the finger, committing on release; the revealed label sits in the exposed side, not under the thumb. Card exit under 150 ms.
- **Undo toast** for about six seconds above the bar; every skip is also reversible from a Skipped list (screen-reader users do not get the toast reliably).
- **Look closer is a state, not a decision:** it picks a reminder time and resurfaces in Today.
- **Gate-failed postings** appear in a separate "Filtered" list with one line saying why ("asks 5+ years") and a one-tap "gate was wrong" that records the correction against the rule.
- **Skip with a reason chip** (optional, one tap: not my level, wrong place, wrong pay, not interested) feeds the rules later.
- A progress line ("7 left"), a real end state, no infinite feed.
- **Peek sheet:** drag the card up to read the full explanation and the posting (below).
**Open design question (prototype both):** one card at a time versus a compact list with a peek sheet. Sources disagree; the owner's own speed and regret decide.

### 3. The job sheet
Opens as a bottom sheet over a dimmed list (detents: peek, half, full), not a new page. Content: verdict and honest confidence; reasons and gaps with the **verbatim quote** and where it sits in the posting; each gap labelled **blocker** or **stretch**; the gate trace in plain words; signals found by code (demo, proof of concept, discovery, presentation, quota, on-call, runbooks) with their phrases; pay and travel as information; the company note; the full posting in a reading column (system font, Dynamic Type, comfortable measure). Actions in a sticky footer: Keep, Look closer, Skip, Open the original. Kept jobs gain **Start a draft**.

### 4. Pipeline
Stages as a horizontal segmented control (Kept, Applied, Talking, Interviewing, Offer, Quiet, Closed), one-line rows below. **Quiet** is automatic: 21 days without a reply moves an application there, confirmed in a batch, reopened if the company resurfaces. Marking **Applied** freezes a receipt: the posting text, the document version and the facts cited. Opening any application shows the **recall card**: why you chose it, the reasons, what you sent, the last action. Follow-ups: a short daily list with a drafted note citing facts; you copy it out. The app never sends anything.

### 5. Drafts (human review)
A reading surface, not a chat. Serif body, calm column. Every sentence that makes a claim carries a small **fact chip**; tapping it shows the fact, its status and its source. **Approving requires checking each claim** (a tick per claim), because explanations alone can raise acceptance of wrong answers: this is the one place friction is deliberate. Sticky Approve, Edit, Reject. A draft that cites a fact whose status does not allow it is blocked by the validator before it reaches the owner. Export to PDF or Word from the approved version; the app never submits.

### 6. You (sheet)
- **Profile:** the fact bank with status and allowed uses; open questions as a short list you can answer (answering one creates a fact).
- **Sources:** the **Screen pile**: new companies from boards wait for approval or a permanent block; per-source terms and caps; Scan now.
- **Usage:** the free-tier panel from ADR-025 (requests, rows written, queue operations, browser minutes, model tokens) with the headroom left.
- **Settings:** appearance, the scoring rules and their versions (read, with a diff when a version changes), digest on or off.

## Look and feel
Keep the decided direction: tactile and calm, warm paper light and monochrome dark, one accent, system fonts (SF Pro for interface, New York for titles and drafts). New: define colour in **OKLCH** so fit bands differ by lightness and shape, not traffic-light hue; bold type for the decisive fact in a row; whitespace over dividers; the accent reserved for the single next action. **Motion:** under 150 ms for repeated actions, richer only for rare moments (an application changing stage, a draft approved); a reduced-motion mode that cross-fades. **Haptics:** an optional wrapper that fails silently; nothing depends on it.

## Build order
1. **Spikes on the owner's phone** (each under an hour, from the research): Base UI Drawer with three detents and an input; a swipe row that does not fight iOS back-swipe; a view transition between two routes in standalone mode; a Declarative Web Push to the installed app with a badge; storage persistence overnight; a gzip budget per route.
2. **Shell and design tokens:** four tabs, the You sheet, OKLCH tokens, reduced motion, the state screens (empty, loading, error). Runs on demo data in demo builds only.
3. **Triage and the job sheet** against the real jobs API, with the fit contract (verdict, reasons, gaps, gate trace) as typed in the scoring engine. Needs the engine wired to a route and the import loaded to be real.
4. **Today**, then **Pipeline** (Quiet, receipts, recall card), then **Drafts** (fact chips, validator, forced claim review), then the **You** screens.
5. **Tablet and desktop layouts** adapt the phone screens; keyboard shortcuts on desktop.
Each step is a small PR with its tests (`uiContract`, token contrast, accessibility), demo data first, real data when the API serves it. The old screens are removed as their replacements ship.

## What this needs from the backend (not built yet)
The scoring engine wired to a route that stores `fit_results`; reasons and gaps as quoted spans; a triage action endpoint with undo; "look closer" reminders; the Quiet rule; receipts at Applied; the Screen pile (`source_policy`); the validator and fact chips; the usage panel's counters. Most tables exist (migrations 0002 to 0005).

## Open questions for the owner
1. **Card or list for triage?** (Prototype both, then you pick by feel.)
2. **Four tabs as proposed?** In particular, Drafts as its own tab, and Profile, Sources and Settings behind "You".
3. **Quiet after 21 days** (a rule taken from one source, not a measured figure): keep, shorten or lengthen?
4. **Daily digest push** (one optional notification): yes, no, or later?
5. **Forced per-claim checking in Drafts:** acceptable friction, or too much?
6. **Name:** keep "Career OS"?
