# EVO-16 plan: strict CSP, Trusted Types, one way to render untrusted text

Two PRs on branches from `main` (see spec Question 3). PR A = steps 1–7 (`feat/EVO-16-csp-report-only`). PR B = steps 8–9 (`feat/EVO-16-csp-enforce`), opened after about a week of zero reports. Start with `npx -y modern-web-guidance@latest retrieve` for `security`, `trusted-types`, `sanitize-untrusted-html`, `secure-external-subresources`, `privacy`. End each PR with a `### Modern Web Guidance` section.

Rust checks on each Rust step: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test -p career-os-api`. Web checks on each web step: `cd web && npm run typecheck && npm test && npm run build`.

## Steps — PR A (report-only)

1. [x] **One renderer for untrusted text** (new `web/src/lib/untrusted/UntrustedMarkdown.tsx`, `web/src/lib/untrusted/safeHttpUrl.ts`; delete `features/files/profile-docs/SafeMarkdown.tsx`, `features/job/fit/ReportMarkdown.tsx`; callers `FitTab.tsx`, `VersionPanel.tsx`, `DocumentCard.tsx`)
   - Move `ReportMarkdown` to `UntrustedMarkdown`, add `headingBase` so profile Docs keep h4/h5, keep `data-testid="report-markdown"`.
   - Verify: existing `profileDocs.test.tsx` and `jobOverviewFit.test.tsx` pass; new unit tests show `<script>`, `<img onerror>`, `[x](javascript:…)` as text; profile Docs keep h4/h5 headings (unit test).
2. [x] **One link check** (`safeHttpUrl` callers: `triage/queue.ts`, `job/activity/format.ts`, `job/overview/DetailsCard.tsx`, `job/overview/form.ts`, `sources/describe.ts`, `files/generated/GeneratedDocsPanel.tsx`, `today/links.ts`)
   - Replace each regex/`startsWith` with `safeHttpUrl(raw)` or `safeHttpUrl(raw, { httpsOnly: true })`.
   - Verify: unit tests for `javascript:`, `data:`, `//host`, padded and mixed-case schemes; `grep -rnE "https\?:|startsWith\('http" web/src --include='*.ts*'` shows only `lib/untrusted` and tests.
3. [x] **Sink ban** (new `web/src/__tests__/no-html-sinks.test.ts`)
   - Walk `web/src`, fail on the sink list in the spec, skipping only this test file.
   - Verify: passes; fails with a planted `el.innerHTML = x` (then removed).
4. [x] **No inline script or style** (`web/index.html`, new `web/public/boot.js`, `web/src/main.tsx`, `web/src/index.css`)
   - Move the boot IIFE to `boot.js` unchanged, loaded by `<script src="/boot.js"></script>` in `<head>`.
   - Wrap the root in `<CSPProvider disableStyleElements>` from `@base-ui/react/csp-provider`; add the `.base-ui-disable-scrollbar` rules.
   - Verify: `grep -c "<script>" web/dist/index.html` is `0` after build; a vitest test fails if `web/index.html` has a `<script>` without `src` or any `<style>`; manual check that a stored dark theme applies before first paint and the Select popup still hides its scrollbar.
5. [x] **Security headers middleware** (new `crates/api/src/middleware/security_headers.rs`, `middleware/mod.rs`, `lib.rs`)
   - `from_fn` middleware, outermost layer. App policy and `/docs` policy as `const`s. In PR A: full policy as `Content-Security-Policy-Report-Only`, minimal policy enforced, companion headers enforced.
   - Verify: TCP tests assert headers on `/`, an SPA deep link (fallback), `/api/me`, a `401` (unknown login), a `404` API route, and `/assets/*`, each compared to the exact policy `const`; the `/docs` policy on `/docs/` only (`/docsx` gets the app policy).
6. [x] **Report endpoint** (new `crates/api/src/routes/csp_report.rs`, `routes/mod.rs`, `middleware/csrf.rs`)
   - `POST /api/csp-report`: 16 KB cap, both content types, one `warn!` (directive, blocked origin/keyword, path without query, sample), `204`. Exempt this one path from the client-header check.
   - Verify: tests for both payload shapes, oversize body `413`, query stripped from the log, and another write without `X-CareerOS-Client` still refused.
7. [x] **Note the EVO-17 follow-up** (`project/STATE.md` open thread only)
   - A Lightpanda smoke test that loads `/` and asserts no `securitypolicyviolation` event, if Lightpanda reports them. Not required for EVO-16. No Playwright fixture or WebKit project is added (Playwright is being replaced in EVO-17).
   - Verify: the line is in `project/STATE.md`.

**Owner window (between PRs):** deploy PR A, use the app on the Mac and the iPhone (Safari 26+) for about a week (main routes, a Select, a dialog, theme switch, triage swipe, `/docs/`), and check `docker compose -p career-os logs app | grep csp-report`. Fix any report in PR A follow-ups. Move on only with zero real reports.

## Steps — PR B (enforce)

8. [ ] **Enforce** (`middleware/security_headers.rs`; remove `routes/csp_report.rs`, its route and the `csrf.rs` exemption)
   - Full policy moves to `Content-Security-Policy`; drop the report-only header, `report-uri`, `report-to`, `Reporting-Endpoints`.
   - Verify: header tests updated; `grep -rn "csp-report\|Report-Only" crates/` is empty; after deploy, `document.body.innerHTML = '<b>x</b>'` in the desktop browser console throws a Trusted Types `TypeError` (manual, nothing added to `web/src`).
9. [ ] **Docs** (`docs/trust.md` §3, `docs/architecture.md`, `project/STATE.md` gotcha)
   - CSP/Trusted Types rule, `lib/untrusted` as the only renderer, sink ban, future HTML = `setHTML()` or plain text; middleware in the layer order.
   - Verify: PII scan of tracked and untracked files (`git status --porcelain`, grep for emails, tailnet host names, personal domains) is clean.

## Verification (report exact output, each PR)

- `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`
- `cd web && npm run typecheck && npm test && npm run build`
- No Playwright run is added or required (EVO-17 replaces it). If the old `e2e/` suite still runs in CI when PR A lands, it must stay green.
- Scanner untouched: `cd scanner && npm test` not needed.
- `curl -sI -H 'Tailscale-User-Login: you@example.com' http://127.0.0.1:<port>/` on a local run shows the headers.

## Notes

- Done inline, no subagents. No env switch: rollback is a revert.
- Versions checked against `web/package-lock.json`: `@base-ui/react` 1.9.0 (has `CSPProvider`), `@tanstack/react-router` 1.170.46.

## Execution Notes / Deviations (PR A, 2026-11-29)

- **`variant` instead of `headingBase`.** `UntrustedMarkdown` takes `variant: 'report' | 'document'`. `document` keeps profile Docs line by line, reads `\#` as a literal hash and uses h4/h5 headings, as `SafeMarkdown` did. The report variant is unchanged.
- **`today/links.ts` keeps its own check.** `calendarLink` allows only Google Calendar hosts, which is stricter than `safeHttpUrl`.
- **Docs updated in PR A.** `docs/trust.md` and `docs/architecture.md` describe the report-only state now, so the docs match what is deployed. Step 9 in PR B only changes "report-only" to "enforced" and removes the report endpoint text.
- **404 test case.** An unknown `/api/...` GET falls through to the SPA `index.html` (200). That is existing behaviour, not changed here. The header test uses a missing job (`/api/jobs/no-such-job`) for a real 404.
- **Swagger UI.** The vendored bundle (v5.32.6) contains one `new Function` and creates a DOMPurify Trusted Types policy. `/docs` has no Trusted Types in its policy. If `new Function` actually runs, the report-only week will show it under `/docs`. Then PR B either adds `'unsafe-eval'` to the `/docs` policy only, or drops `/docs`.
- **Vite build warning.** The existing warning about chunks larger than 500 kB is unchanged.
