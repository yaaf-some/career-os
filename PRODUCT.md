# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

A React PWA served by the app's own Rust server. It is used installed on iOS (Safari home-screen PWA) and in a desktop browser.

## Users

- **The owner.** One job seeker who runs career-os on their own hardware and reaches it over a private tailnet. They work **phone-first**: the daily queue and status checks happen on the installed iPhone PWA in short sessions. They go to the desktop for depth: tailoring documents, reading a job closely, editing rules and sources, and setup.
- **Household users (optional).** A few people on the same host, each with their own database and the same app. One of them is the admin.

## Product Purpose

career-os gives one candidate the whole job-search pipeline on hardware they own: discovery, fit evaluation, tailored documents, application tracking and reply monitoring.

The core job of a session is to **decide fast and act on a few**. Clear the incoming queue quickly, then push a small number of good-fit applications forward with tailored, grounded documents. A good session leaves the queue empty and moves one or two applications on. Pipeline tracking supports this, but it isn't the point.

## Positioning

A private, self-hosted job-search tool where:

- every AI call runs on the owner's own machine (local models only; no job text, profile fact or prompt leaves the host);
- every generated sentence traces back to a source file the owner wrote (zero fabrication);
- nothing is sent or submitted without the owner's explicit confirmation.

Hosted job trackers can't truthfully claim these.

## Operating Context

- **Surfaces:**
  - **Today:** focus, goal and momentum.
  - **Triage:** the incoming queue, with keyboard and swipe verdicts.
  - **Jobs and Tracker:** the pipeline, as a list and a board.
  - **Job page:** overview, fit, documents and activity.
  - **Files:** profile documents and generated documents in Google Drive.
  - **Sources:** boards and companies to scan.
  - **Settings:** rules and scoring, AI, connections, appearance, household.
  - **Onboarding:** first run.
  - **Shell:** command palette, quick add, status footer.
- **Rituals:** a daily triage pass on the phone. Then a desk session to read a job's fit, generate and review a tailored resume and cover letter as Google Docs, and record activity (applied, replies, interviews).
- **Inputs:** job postings from scanned boards (untrusted text), the owner's profile documents in Drive, Gmail and Calendar signals. Outputs are Google Docs and Gmail **drafts**, never sent mail.
- **Keyboard-heavy on desktop** (J/K-style navigation, a command palette). Touch and swipe on the phone.

## Capabilities and Constraints

- Local-only AI through Ollama. It's slow compared with a cloud model, so long work shows progress and runs in the background.
- Job postings and emails are untrusted data. They are shown as text and never followed as instructions.
- Generated candidate content must cite its source facts. Where the data really has a source, the UI shows it.
- Writes to Google need an explicit confirmation and are rate-limited.
- Single-user sovereignty: no accounts, sign-up, billing or multi-tenant features.
- Must work on current iOS Safari as an installed PWA, including safe areas and touch targets. Baseline Newly Available features are allowed only when feature-detected. No polyfills.
- Strict CSP: no inline scripts or styles, and no HTML sinks.
- Public code, private data: the repository and every design artifact use synthetic data only.

## Brand Commitments

- **Gamified (owner decision, 2026-11-30, EVO-21).** Streaks, goals, levels and celebrations are wanted. This replaces an earlier "calm, no gamification" commitment. Two design rules keep it honest:
  - reward **decisions and quality steps** (a triage verdict, a tailored application, a follow-up sent), not raw volume or outcomes the owner can't control (replies, offers);
  - a missed day never erases progress: streaks allow rest days or freezes.
- **Light and dark are both first-class.** Both themes exist and get equal care, with a system-following default.
- Everything else visual is open, including the product name. The current look (EVO-12) is the incumbent, not a commitment.

## Evidence on Hand

- Synthetic fixtures for demos and screenshots: `e2e/fixtures/` (jobs and a profile data directory), loaded through `e2e/run-local.sh` and `e2e/seed.sh`.
- No testimonials, users, metrics or press exist, and none may be invented.

## Product Principles

1. **Speed of decision over breadth of display.** The next decision is always obvious and one action away.
2. **Trust is visible.** Sources, confirmations and the local-only boundary are shown, not hidden.
3. **Phone for the queue, desk for depth.** Each surface is designed for the device it's really used on.
4. **Momentum is earned and visible.** Colour and motion carry meaning (status, stage, focus, progress); celebrations mark real steps the owner took.
5. **The owner stays in control.** Nothing irreversible or outward-facing happens without a clear confirm.

## Accessibility & Inclusion

- WCAG 2.2 AA: text at 4.5:1, control borders and focus at 3:1.
- A keyboard path for every core action, and a label on every icon-only control.
- `prefers-reduced-motion` and OS text scaling are respected.
- 44px touch targets under a coarse pointer.
