# EVO-16: Strict CSP, Trusted Types, one way to render untrusted text

**Status:** Approved (2026-11-29; owner accepted every proposed answer). In progress: PR A (report-only).
**Linear:** JOB-20 (EVO-16, Track F: web security). Depends on EVO-2.
**Source:** `project/evolution.md` (no track blueprint). Guides: `security`, `trusted-types`, `sanitize-untrusted-html`, `secure-external-subresources`, `privacy` (`npx -y modern-web-guidance@latest retrieve <id>`).

## Problem

Job postings, emails and AI output are untrusted (`docs/trust.md` §3). The web app renders them safely today, but nothing in the browser enforces that:

1. **No security headers at all.** `build_router` (`crates/api/src/lib.rs`) serves the SPA through `ServeDir` + `ServeFile` fallback and adds only CORS, CSRF, auth and trace layers. There is no `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` or `Permissions-Policy`. One slip (`dangerouslySetInnerHTML`, a `javascript:` link, a new dependency) would run script with the owner's Tailscale identity and Google token behind it.
2. **One inline script.** `web/index.html` has an inline theme/accent/density boot script. A strict `script-src` blocks it.
3. **One inline `<style>`.** Base UI 1.9 `Select.Popup` renders a `<style>` element (hides the scrollbar, class `base-ui-disable-scrollbar`) unless `CSPProvider disableStyleElements` is set. A strict `style-src` blocks it.
4. **Two copies of the "safe Markdown" renderer.** `features/files/profile-docs/SafeMarkdown.tsx` and `features/job/fit/ReportMarkdown.tsx` each turn untrusted Markdown into React text nodes. About seven files check `http(s)` links with their own regex (`triage/queue.ts`, `job/activity/format.ts`, `job/overview/DetailsCard.tsx`, `job/overview/form.ts`, `sources/describe.ts`, `files/generated/GeneratedDocsPanel.tsx`, `today/links.ts`). Nothing stops a third copy, or a raw-HTML path, from appearing.
5. **No browser check runs on Safari.** The PWA's main device is an iPhone, and Playwright is being replaced (EVO-17). So the policy is checked by header tests, a sink ban and a report-only week on the real devices.

## Already covered (no work)

| Item | Where |
|---|---|
| No raw HTML in the browser | `grep` of `web/src`: no `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, `srcdoc`, `<iframe>`. JOB-14 rule: untrusted text is plain text. |
| Server-made Doc HTML is escaped | `integrations/drive.rs` `escape_html` / `markdown_to_doc_html` (sent to Google, never to the browser) |
| No third-party subresources | Built `index.html` loads only `/assets/*.js`, `/assets/*.css`, same-origin icons and manifest. No CDN, fonts, analytics. SRI is not needed (`secure-external-subresources`). |
| No service worker or workers | Only `manifest.webmanifest`; no `serviceWorker.register`, no `new Worker`. |
| No inline styles in markup | React `style={{}}` (about 50 uses) and Floating UI positioning write through CSSOM, which CSP does not block. CSS bundle has no `url(...)` or `@font-face`. |
| Outside links | `rel="noopener noreferrer"` on every `target="_blank"`; OAuth leaves in the same window (`location.assign`). |
| Cross-site writes | `middleware/csrf.rs`: `X-CareerOS-Client` on every write, `Sec-Fetch-Site`/`Origin` check (EVO-2). |
| SSR-only script paths | TanStack Router scroll restoration uses `sessionStorage` only on the client; Base UI `PrehydrationScript` (Tabs indicator) is a stub in browser builds. The report-only week (Question 2) is the proof. |

## Goals

- **Security headers on every response** (SPA, assets, JSON, errors, 404 fallback), set by one Axum middleware.
- **Strict CSP for the app:** scripts and styles from `'self'` only, no inline, no `eval`, no plugins, no framing, no workers.
- **Trusted Types enforced with no policies** (`require-trusted-types-for 'script'; trusted-types 'none'`). Any string write to `innerHTML` and friends throws in Chrome, Edge, Firefox 148+ and Safari 26+.
- **One module for untrusted rich text:** `web/src/lib/untrusted/` with `UntrustedMarkdown` (the merged renderer) and `safeHttpUrl()` (the one link check). A vitest test bans HTML sinks in `web/src`.
- **Report-only first, then enforce.** Rust tests pin the exact headers per route; the report-only week on Mac and iPhone catches what tests can't.

## Non-Goals

- **An HTML sanitizer library (DOMPurify).** Nothing renders HTML, and none is needed. If a future feature must show HTML, it uses `element.setHTML()` where `'setHTML' in Element.prototype` and falls back to plain text. Not DOMPurify, because the Sanitizer API is missing in Safari (`sanitize-untrusted-html`) and a fallback library would need its own Trusted Types policy. See Question 1.
- **HSTS, COEP, cross-origin isolation.** TLS ends at `tailscale serve` (Caddy after EVO-4). HSTS belongs at that edge. The app needs no `SharedArrayBuffer`.
- **Studio rendering (EVO-15).** EVO-15 builds its draft/review views on `UntrustedMarkdown` and cites the same guides.
- **Nonces or `'strict-dynamic'`.** See Design.

## Owner questions

1. **Sanitizer:** "one shared sanitizer" becomes "one text-only renderer plus a sink ban". No HTML sanitizer is added. (Proposed: yes. Showing HTML later means `setHTML()` with a plain-text fallback, behind its own ticket.)
2. **Violation reports:** add `POST /api/csp-report` that only logs? Browsers send reports without `X-CareerOS-Client`, so the route needs a path exemption in `csrf.rs`. That is a small hole in the EVO-2 rule, even though the route changes nothing. (Proposed: yes, for the report-only weeks only. It logs one capped line with no database row, then is removed in the enforce PR. iPhone violations are otherwise invisible unless the iPhone is cabled to Safari Web Inspector. This departs from `security` §3.2, which keeps reporting on the enforced header. The alternative is to keep the log-only endpoint and its exemption after PR B.)
3. **Rollout:** two PRs. PR A enforces the low-risk headers and sends the full policy as `Content-Security-Policy-Report-Only`. PR B, after about a week of normal Mac and iPhone use with zero reports, moves it to the enforced header. No env switch: rollback is a revert. (Proposed: yes.)
4. **`/docs` (Swagger UI):** keep it, with a looser policy of its own: `img-src 'self' data:`, `style-src 'self' 'unsafe-inline'`, no Trusted Types. Scripts stay `'self'`. (Proposed: keep. The alternative is to serve only `/api/openapi.json`.)
5. **Referrer:** `Referrer-Policy: no-referrer`, so job boards and Google never see the tailnet host name. (Proposed: yes. No feature reads the referrer; the CSRF check uses `Origin`/`Sec-Fetch-Site`.)

## Design

**App policy** (every path except `/docs`):

```
default-src 'self'; script-src 'self' 'report-sample'; style-src 'self' 'report-sample';
img-src 'self'; font-src 'self'; connect-src 'self'; manifest-src 'self';
object-src 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'none';
form-action 'self'; worker-src 'none';
require-trusted-types-for 'script'; trusted-types 'none'
```

- **Why `'self'` and not nonces or hashes** (`security` §3.2 prefers them). This is a static, cached SPA with no third-party scripts. `nosniff` stops a JSON response being run as a script. No user files are served from the origin. With the inline script moved out, there is nothing to hash. Hashing the boot script was rejected: it is a build step for no gain.
- **Inline boot script** moves to `web/public/boot.js`, loaded as a classic blocking `<script src="/boot.js">` in `<head>`. It runs before first paint as before, so there is no theme flash.
- **Base UI:** wrap the app in `<CSPProvider disableStyleElements>` (`main.tsx`). Add the two scrollbar rules for `.base-ui-disable-scrollbar` to `web/src/index.css`.
- **Companion headers, enforced from PR A:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Cross-Origin-Resource-Policy: same-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()` (`privacy`, `security` §3.4–3.5). PR A also enforces a minimal CSP (`object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`) next to the full report-only one (`security` §2.2).
- **Axum:** new `crates/api/src/middleware/security_headers.rs`, an `axum::middleware::from_fn` added as the **outermost** layer in `build_router`, so 401/403/428 refusals and the `ServeFile` fallback carry the headers too. It picks the `/docs` policy only for the path `/docs` or the `/docs/` prefix (not `/docsfoo`). `tower-http` has no `set-header` feature enabled here, and a path switch is needed anyway. The policy strings are `const`s in that file.
- **Reports (Question 2, PR A only):** `report-uri /api/csp-report` (Safari) plus `Reporting-Endpoints: csp="/api/csp-report"` and `report-to csp` (Chromium). The handler accepts `application/csp-report` and `application/reports+json`, with a 16 KB body cap. It logs one `warn!` with the directive, the blocked URI reduced to its origin or keyword, the document path without its query (`security` §2.3), and the sample. It returns `204`.
- **Trusted Types and old Safari:** Safari 26+ enforces it (Baseline Newly Available since 2026-02-24, per `trusted-types`). Older Safari ignores the two directives but still gets `script-src`. No tinyfill or polyfill is needed because the app creates no policies. Adding a service worker or `Worker` later needs a named `TrustedScriptURL` policy (both are sinks) and a `worker-src` change.
- **Untrusted text module** (`web/src/lib/untrusted/`): `UntrustedMarkdown.tsx` is `ReportMarkdown` (the superset: tables, code, quotes) plus a `headingBase` prop, so profile Docs keep their h4/h5 levels. It keeps `data-testid="report-markdown"`. `safeHttpUrl(raw): string | null` parses with `new URL` and allows only `http:`/`https:` (`https:` only where callers need it). `SafeMarkdown.tsx`, `ReportMarkdown.tsx` and the regex checks are replaced by these.
- **Sink ban:** `web/src/__tests__/no-html-sinks.test.ts` reads every `web/src/**/*.{ts,tsx}` and fails on `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `setHTMLUnsafe`, `parseHTMLUnsafe`, `eval(`, `new Function`, `srcdoc`. There is no ESLint in `web/`, so a test is the cheapest gate.
- **Verification (no Playwright; EVO-17 replaces it):**
  - Rust TCP tests assert the **exact** header set and policy string per route: `/`, an SPA deep link, `/assets/*`, `/api/me`, a `401`, a `404`, `/docs/` (Swagger policy) and `/docsx` (app policy).
  - Vitest: the sink ban, plus `web/index.html` has no inline `<script>` or `<style>` (every `<script>` has `src`).
  - Report-only week (Question 2): the owner uses the app on the Mac and the iPhone, including a Select, a dialog, a theme switch and `/docs/`. `csp-report` log lines are the signal.
  - Follow-up for EVO-17, not required here: a Lightpanda smoke test that loads `/` and asserts no `securitypolicyviolation` event, if Lightpanda reports CSP events.
- **Dev server** (`npm run dev`): Vite serves its own HTML without these headers, so HMR's inline scripts keep working. The policy applies to `vite build` output served by Axum.

## Acceptance Criteria

- [ ] Rust tests show every response from Axum (`/`, an SPA deep link, `/assets/*`, `/api/me`, a `401`, a `404`) carries the companion headers and the exact app CSP. `/docs/` carries the Swagger policy, `/docsx` the app policy.
- [ ] PR A: the full policy is in `Content-Security-Policy-Report-Only`, the minimal one is enforced, and `/api/csp-report` logs a capped line and returns `204` without `X-CareerOS-Client`. Other writes still need it.
- [ ] PR B: the full policy is in `Content-Security-Policy`, the report-only header and `/api/csp-report` (and its CSRF exemption) are gone.
- [ ] Built `web/dist/index.html` has no inline `<script>` or `<style>`. The theme still applies before first paint.
- [ ] `Select` popups look the same with `disableStyleElements` (no scrollbar).
- [ ] Zero real `csp-report` lines after about a week of Mac and iPhone use (gate for PR B).
- [ ] After PR B is deployed, the owner runs `document.body.innerHTML = '<b>x</b>'` in the desktop browser console and sees a Trusted Types `TypeError` (one manual check; nothing added to `web/src`).
- [ ] `SafeMarkdown.tsx` and `ReportMarkdown.tsx` are gone; profile Docs, fit reports and document previews render through `UntrustedMarkdown`; XSS payloads (`<script>`, `<img onerror>`, `javascript:` links) show as text in unit tests.
- [ ] `no-html-sinks.test.ts` fails on a planted `innerHTML` and passes on `main`.
- [ ] Owner check on the iPhone (Safari 26+) during the report-only week: install, theme switch, triage swipe, a Select, zero reports logged.

## Docs Impact

- `docs/trust.md` §3 "Rendering": the CSP and Trusted Types rule, the single `lib/untrusted` module, the sink ban, and how to show HTML later (`setHTML()` or plain text).
- `docs/architecture.md`: the security-headers middleware in the layer order.
- `AGENTS.md` or `project/STATE.md` gotcha: no inline scripts or styles; a new library that injects scripts or styles needs a report-only check first.
