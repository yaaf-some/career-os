# Career-OS — UX & Frontend Redesign Spec

**Stack:** React 19 PWA \+ [Base UI (`@base-ui/react`)](https://base-ui.com/) \+ [TanStack Table (`@tanstack/react-table`)](https://tanstack.com/table/latest), served statically by Rust/Axum (`STATIC_DIR=/app/static`).

*Reference mockups:* `mockups/03-mockup-triage-inbox-warm-paper.jpg`, `mockups/04-mockup-pipeline-hub-dark-cockpit.jpg`, `mockups/05-mockup-mobile-pwa-swipe-and-studio.jpg`

## 1\. "Vibe-Coded" Anti-Patterns to Eliminate

1. **Card-in-card soup:** Remove nested bordered cards, heavy drop shadows, and competing pills; use `1px` hairline dividers.  
2. **Mixed mental models:** Separate fast triage, tabular pipeline management, and AI resume drafting into 3 distinct modes.  
3. **Token drift:** Ban raw hex values and ad-hoc spacing in JSX; enforce semantic CSS variables.  
4. **Mouse-heavy triage:** Add single-key shortcuts (`J`/`K`, `E`, `X`, `S`, `Z`) and optimistic UI \+ Undo toasts.  
5. **Siloed Google Workspace:** Surface Gmail threads and Google Calendar interviews inline inside each job's context drawer.

## 2\. Target 3-Mode Operating Loop (+ Global `⌘K`)

- **Mode 1 — Triage Inbox (Evolved "Job-Tinder"):** Desktop master-detail split pane (left \= queue \+ Fit Score pill; right \= reading sheet, 4-segment Fit Horizon bar, local AI tags/red flags, `J/K/E/X/S/Z` shortcuts). Collapses to single-card swipe sheet on mobile PWA.  
- **Mode 2 — Pipeline Hub \+ Unified Google Drawer:** Linear-style grouped [TanStack Table](https://tanstack.com/table/latest/docs/overview) (`Shortlisted -> Applied -> Interview -> Offer`). Row click opens a [Base UI Dialog/Drawer](https://base-ui.com/react/components/dialog) merging JD, live **Gmail threads**, and **Google Calendar** interviews into one chronological timeline.  
- **Mode 3 — Application Studio (Human-Gated AI Workbench):** Shortlisted roles only. Side-by-side split: JD requirements \+ grounded `DATA_DIR` facts (left) vs. tailored resume/outreach diff with citations \+ LiteLLM cost pill (right).

## 3\. Visual Direction Decision — Locked

- **Light Mode \-\> Refined Warm Paper:** `#FAF8F5` canvas, `#FFFFFF` sheet, `1px` `#E7E4DD` hairlines, muted terracotta `#C85A32` accent, monospace for Fit Scores/dates/shortcuts.  
- **Dark Mode \-\> Linear Monochrome Cockpit:** `#0F1012` canvas, `#16181C` surface, `1px` `#262930` hairlines, ice-blue `#60A5FA` accent, high-density 13–14px UI.  
- **Daily Briefing Mode:** `"Today's Focus"` filter pill inside Mode 1 (Triage) surfacing today's Calendar interviews \+ unanswered Gmail threads \+ top overnight JDs.

## 4\. Drop-In UI Design Contract (Add to `AGENTS.md` / `CLAUDE.md`)

- Use ONLY semantic CSS custom properties (`--bg-canvas`, `--bg-surface`, `--border-hairline`, `--text-primary`, `--text-muted`, `--accent`) defined in `web/src/index.css`; zero raw hex colors in JSX.  
- Wrap all interactive primitives (`Button`, `Badge`, `Dialog`, `Menu`, `Popover`, `Input`) in `web/src/components/ui/` built on [Base UI](https://base-ui.com/react/handbook/composition).  
- Strict 4px/8px spacing grid, max 3 font sizes per view, zero nested bordered cards, max 1 primary CTA per viewport.  
- Every core action requires a keyboard shortcut and an accessible `aria-label`; verify Light/Dark \+ Desktop/Mobile via `e2e/` Playwright screenshots.  
- **Google Modern Web Guidance 1.0 (Agent Standard):** Install/follow [Google Modern Web Guidance 1.0](https://developer.chrome.com/blog/modern-web-guidance-v1) ([Get Started](https://developer.chrome.com/docs/modern-web-guidance/get-started)) in coding agents to prefer [Baseline](https://web.dev/baseline) primitives: native [Popover API](https://web.dev/blog/popover-api), native [View Transitions API](https://web.dev/articles/designing-view-transitions?hl=en), [INP \<= 200ms](https://web.dev/articles/inp), [PWA offline queueing](https://web.dev/learn/pwa), and Core Web Vitals (`LCP <= 2.0-2.5s`, `CLS <= 0.1`) on future public/multi-user routes.

## 5\. API Payload Contract, Security Audit & Verification

### Job Context Drawer API (`GET /api/jobs/:id/context`)

```json
{
  "job": { "id": "string", "title": "string", "company": "string", "fit_total": 92, "fit_parts": { "stack": 95, "scope": 90, "growth": 92, "comp": 88 }, "triage_status": "shortlisted" },
  "gmail_threads": [{ "thread_id": "string", "subject": "string", "from": "string", "snippet": "string", "last_date": "ISO-8601" }],
  "calendar_events": [{ "event_id": "string", "title": "string", "start": "ISO-8601", "meet_url": "string | null" }]
}
```

### Security & Dependency Viability: `@tanstack/react-table` (2026 Audit)

- [CVE-2026-45321](https://nvd.nist.gov/vuln/detail/CVE-2026-45321) (May 11, 2026; [Postmortem](https://tanstack.com/blog/npm-supply-chain-compromise-postmortem)) and [CVE-2026-102989](https://nvd.nist.gov/vuln/detail/CVE-2026-102989) (Sept 30, 2026\) hit TanStack Router/Start only; **`@tanstack/react-table` was unaffected** ([Brandefense](https://brandefense.io/knowledge-hub/vulnerabilities/cve-2026-45321/)).  
- **Mandatory npm Guardrails:** Enforce `npm ci --ignore-scripts`, lockfile integrity hashes, and a 7-day release cooldown (`minimumReleaseAge`).

### Frontend Non-Goals, Multi-User UX & Verification

- **Non-Goals:** Do NOT add Redux/Zustand; do NOT replace `@base-ui/react` or `@tanstack/react-table`; do NOT break Axum static serving (`STATIC_DIR=/app/static`); do NOT expose raw Google OAuth tokens to the client.  
- **Multi-User UX:** Separate User Settings (Fit weights, personal Google OAuth, BYOK budget, logout) from System Admin Health (Litestream, scraper queue, M2 MLX status); namespace client/PWA caches by `user_id` and clear on logout.  
- **Verification:** `npm run typecheck && npm run build` in `web/`; `npx playwright test` in `e2e/` asserting keyboard Triage (`J/K/E/X/S/Z`), mobile viewport (`390x844`), Light/Dark swap, and Studio `403` guard.

## 6\. Drop-In Frontend Refactor Prompts

- **Prompt A — Design System & `ui/` Cleanup:** Audit `web/src`, centralize semantic tokens in `index.css`, wrap Base UI primitives in `components/ui/`, remove nested card borders/shadows, and append the UI Design Contract to `AGENTS.md`.  
- **Prompt B — Triage Inbox Overhaul:** Implement Desktop Split-Pane \+ Mobile Swipe Sheet for Mode 1, compact 4-segment Fit Horizon bar, and `J`/`K`/`E`/`X`/`S`/`Z` keyboard engine with Undo toast.  
- **Prompt C — Unified Job Drawer & Application Studio:** Wire Gmail threads and Google Calendar events into a Base UI slide-over drawer from the grouped TanStack Table, and build the side-by-side Application Studio gated to Shortlisted jobs with LiteLLM cost badge.