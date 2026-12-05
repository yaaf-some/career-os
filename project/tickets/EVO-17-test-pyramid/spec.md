# EVO-17 · Chrome DevTools Test Pyramid (`chrome-devtools-mcp` + Vitest + `puppeteer-core`, Retiring Playwright)

- **Status:** Proposed (2026-12-03, owner authorized dropping Playwright, removing Stagehand, installing Google Chrome, and skipping WebKit tests).
- **Linear:** [JOB-24](https://linear.app/yaaf-some/issue/JOB-24/evo-17-test-pyramid-rust-api-tests-vitest-ui-lightpanda-smoke-in-ci) *(supersedes the earlier Lightpanda draft in `JOB-24` and [docs/archive/evolution-2026-12.md](../../../docs/archive/evolution-2026-12.md); adapted for native macOS Google Chrome + `chrome-devtools-mcp` `1.15.0`)*.
- **Depends on:** None hard; coordinates cleanly with **EVO-27b** (`PR #135`) on `outside-writes` / `mail-draft` coverage.

---

## Problem & Context

The current [e2e/](../../../e2e/playwright.config.ts) suite runs 15 Playwright (`@playwright/test` `1.65.1`) specs against dual [e2e/run-local.sh](../../../e2e/run-local.sh) instances (`18100` open + `18150` unused `household` server):

1. **Redundant coverage:** Most mocked `page.route(...)` UI flows in `unit-1` through `unit-10` already have parallel unit coverage in [web/src/__tests__/](../../../web/src/__tests__) (`36` Vitest + `jsdom` files), while pure HTTP/CSRF/scanner checks (`alerts-mail` tests 1–2, `basics` tests 3–5, `outside-writes`) use zero browser DOM.
2. **Unused dual server:** `householdPort` (`18150`) is booted on every run even though **0** specs import or use it (Household Users were removed in `EVO-24`).
3. **Heavy artifact sprawl:** Happy paths write 100+ PNG screenshots to `e2e/artifacts/` on every run.
4. **Separate agent-live-testing tooling:** We just installed Google Chrome (`158.0.8127.108`) and `chrome-devtools-mcp@1.15.0` (`chrome-devtools` CLI + skills) cleanly on the host and retired Stagehand `browse` + Playwright WebKit (real Apple Safari / iPhone remains manual per [AGENTS.md](../../../AGENTS.md) Browser Policy).

Rather than doing a 1:1 port of Playwright wrappers or adding an incomplete third engine (Lightpanda/Obscura), this change readjusts the test pyramid specifically around **Rust integration/HTTP checks + Vitest (`web/` + `e2e/`) + `puppeteer-core` (`26.0.0`, Apache-2.0) + `chrome-devtools-mcp` (`1.15.0`, Apache-2.0)**.

---

## Goals

1. **Remove Playwright completely:** Delete `@playwright/test`, `playwright`, `playwright-core`, `e2e/playwright.config.ts`, and `npm run install-browser`; convert [e2e/make-icons.mjs](../../../e2e/make-icons.mjs) to `puppeteer-core` + Chrome.
2. **Retain 100% of unique real-browser coverage while deduplicating:** Consolidate the 15 Playwright specs into **6 focused, non-duplicative files** (`1` fast non-browser HTTP/scanner test + `5` real-Chrome Vitest specs) sharing one throwaway [e2e/run-local.sh](../../../e2e/run-local.sh) server (dropping unused `householdPort`).
3. **Add `scripts/devtools.sh` (`chrome-devtools` CLI wrapper):** Provide an agent-ready live-test and diagnostics runner against both throwaway `local` stacks (`e2e/run-local.sh` + `e2e/seed.sh`) and read-only `live` Tailnet HTTPS `:8080` checks (console errors, CSP reports, light/dark + mobile emulation, Lighthouse a11y/PWA, `configure_webauthn`).
4. **Zero `.env` secret leaks or telemetry:** Disable Chrome DevTools telemetry (`--no-usage-statistics`, `--no-performance-crux`, `CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1`), redact network headers, isolate browser profiles (`--isolated`), and never expose `.env` credentials.

---

## Non-Goals

- No WebKit / Safari browser automation (real iPhone & macOS Safari checks stay manual).
- No Stagehand SDK/`browse` or Obscura test runner (Stagehand removed; Obscura remains deferred to `EVO-18` PR 10b if JS-board discovery counts require it).
- No mutating/destructive automation against the live deployed Tailscale instance or live DB (`live` mode in `scripts/devtools.sh` is strictly read-only GET routes + diagnostics).
- No change to `web/src/__tests__/` (`uiContract.test.ts`, `tokenContrast.test.ts`, `no-html-sinks.test.ts`) or `crates/api` runtime behavior.

---

## Architecture & Adjusted Test Pyramid

| Layer | Runner & Engine | Scope (what belongs here) |
| --- | --- | --- |
| **1. API, Security & Persistence** | `cargo test` (`crates/api`) + non-browser Vitest HTTP test (`e2e/specs/http-and-scanner.test.ts`) | CSRF (`sec-fetch-site: cross-site`, missing `X-CareerOS-Client`), `/sw.js` & `/` CSP headers, secret redaction, `/manifest.webmanifest` & PNG icons, Rust API <-> `scanner/src/server.mjs` HTTP contract, SQLite/disk persistence |
| **2. Component & Flow Unit Tests** | Vitest + `jsdom` (`web/src/__tests__/`) | Mocked-`fetch` UI interaction, edge errors (`409 DOC_CONFLICT`, bulk partial failure, 500 stage rollback), validation, plain-text XSS escaping, static design-token & contrast contracts |
| **3. Focused Real-Chrome E2E** | Vitest `5.1.2` + `puppeteer-core` `26.0.0` driving local Chrome (`e2e/`) | Only behaviors `jsdom` cannot prove: built `web/dist` boot with zero console/page/CSP errors, pre-paint `boot.js` with `/assets/*.js` aborted, real CSS box heights/overflow/sticky viewport/tab transition, CDP `WebAuthn` CTAP2 passkey ceremony, CDP `Input.dispatchTouchEvent` / `synthesizeScrollGesture` touch physics & `prefers-reduced-motion`, real Lexical `[contenteditable]` `ClipboardEvent('paste')` Trusted Types sanitization, `datetime-local` TZ conversion & `#print-root` |
| **4. Agent Live Testing & Audits** | `chrome-devtools-mcp` (`chrome-devtools` CLI `1.15.0`) via `scripts/devtools.sh` | Interactive debugging, `local` throwaway full-stack smoke + optional Lighthouse (`a11y`/`pwa`), and strictly read-only `live` Tailnet HTTPS `:8080` smoke checks |

### Why `puppeteer-core` + `vitest` for Layer 3 alongside `chrome-devtools` CLI for Layer 4

- `chrome-devtools-mcp@1.15.0` itself is built on `puppeteer` (`26.0.0`) + Chrome DevTools, using Chrome stable (`/Applications/Google Chrome.app`) or `CHROME_PATH` with **no Playwright downloads**.
- Keeping automated CI assertions in `vitest` + `puppeteer-core` gives real `page.createCDPSession()` (`WebAuthn.*`, `Input.dispatchTouchEvent`, `Input.synthesizeScrollGesture`), `page.setRequestInterception(true)` (for blocking `/assets/*.js`), `emulateMediaFeatures`, and sub-second JS assertions inside one shared Chrome process — avoiding fragile multi-process bash calls per assertion.
- Meanwhile `chrome-devtools` CLI excels at interactive agent workflows (`take_snapshot`, `click`, `list_console_messages`, `list_network_requests`, `lighthouse_audit`, `configure_webauthn`, `--categoryPwa`, `live` read-only smoke).

---

## Old-to-New Mapping (All 15 Playwright Specs Preserved)

| Existing Playwright spec | Unique coverage preserved | New home |
| --- | --- | --- |
| `alerts-mail.spec.ts` | Tests 1–2 (`/sw.js`, `/` CSP headers, secret redaction, `/api/sync/mail` `409`) -> Layer 1 HTTP; Tests 3–4 (Settings render + alert pref persistence across reload) -> Chrome E2E | `http-and-scanner.test.ts` & `boot-and-routes.test.ts` |
| `basics.spec.ts` | Tests 3–5 (CSRF `403`, bare HTTP missing `X-CareerOS-Client`, Rust API <-> `scanner` `/fetch-description` & `/backfill-descriptions`) -> Layer 1 HTTP; Tests 1–2 (mobile drag delta `>100px`, SQLite HTML strip on paste) -> Chrome E2E | `http-and-scanner.test.ts` & `touch-and-triage.test.ts` |
| `outside-writes.spec.ts` | Tests 1 & 3 (Apple Mail draft keep + `409` missing IMAP) -> Chrome E2E (`outside-writes` `/api/outside-writes` stays checked until `EVO-27b` drops Google write guards) | `live-crud-and-layout.test.ts` *(dropped cleanly in `EVO-27b`)* |
| `setup-passkey.spec.ts` | Real CDP `WebAuthn.enable` + `addVirtualAuthenticator` (`ctap2`, `internal`, resident key, UV) on `localhost`, `UNLOCK_REQUIRED`, `/settings?edit=mail` unlock-over-sheet, `Escape`, desktop right-edge layout, mobile no overflow | `passkey-and-unlock.test.ts` |
| `unit-1-jobs-list-board.spec.ts` | Mobile `Input.dispatchTouchEvent` drop-dock drag vs `Input.synthesizeScrollGesture` horizontal board scroll, desktop drag, quick-add duplicate, URL filters + Back, bulk & archive/restore, light/dark no overflow *(drops redundant `page.route` bulk/500 failure cases covered in `jobsListBoard.test.tsx`)* | `touch-and-triage.test.ts` |
| `unit-2-overview-fit.spec.ts` | Real SQLite job edit/tag/note/archive/delete (`404`), `AI_DEMO_MODE` rescore + evaluation history, desktop right-rail vs mobile Fit tab, light/dark no overflow | `live-crud-and-layout.test.ts` |
| `unit-3-activity.spec.ts` | Test 1 (timeline CRUD, cross-job contacts + email validation, next-step pipeline add, draft persistence); Test 2 (`page.route` mocked mail/calendar already in `activity.test.tsx`) | `live-crud-and-layout.test.ts` |
| `unit-4-documents.spec.ts` | Real Lexical `[contenteditable]` `ClipboardEvent('paste')` XSS HTML test under Chrome Trusted Types (`editor-paste`) with zero `/api/csp-report`, real `AI_DEMO_MODE` tailor + SQLite versions, `#print-root` sync print | `editor-paste-and-print.test.ts` |
| `unit-5-triage-deck.spec.ts` | Mouse drag flick + `[data-glow]`/`[data-badge]` opacity, CDP `Input.dispatchTouchEvent` vertical scroll vs sideways swipe + lock, `prefers-reduced-motion: reduce`, `44px` tap floor, undo-after-send clearing `application_stage`, desktop split-pane keyboard nav + celebration + Back | `touch-and-triage.test.ts` |
| `unit-6-rules.spec.ts` | Real YAML <-> DB import/save/history/restore round-trip, sticky `rules-save-bar` `inViewport` above mobile nav, light/dark no overflow | `live-crud-and-layout.test.ts` |
| `unit-7-profile-docs.spec.ts` | Test 1 (real disk `$CAREER_OS_DATA_DIR` `.md` + SHA-256 `expected_hash` CRUD + `#print-root` print, light/dark no overflow); Test 2 (`409 DOC_CONFLICT` already in `profileDocs.test.tsx`) | `editor-paste-and-print.test.ts` |
| `unit-8-sources.spec.ts` | Real SQLite `/api/sources` + `/api/search-presets` CRUD & long-token wrapping with zero horizontal overflow *(drops redundant `page.route` error/escaping mocks covered in `sourcesManager.test.tsx`)* | `live-crud-and-layout.test.ts` |
| `unit-9-today.spec.ts` | Real DB `/api/today`, weekly goal, `datetime-local` browser-TZ snooze -> UTC ISO, once-only `.confetti-piece` across reload, `#today-moves` deep link, light/dark no overflow | `live-crud-and-layout.test.ts` |
| `unit-10-files-mobile.spec.ts` | Real `/api/files` + `/manifest.webmanifest` & PNG icons -> `http-and-scanner.test.ts`; **`boot.js` pre-paint `data-density="compact"` with `/assets/*.js` aborted**, real CSS height (`compact` vs `>=44px` coarse floor), `Control+k` palette jump, phone dock/More -> Chrome E2E *(drops `GoogleCard` test in `EVO-27b` or cleanly once torn down; keeps CalDAV card smoke)* | `boot-and-routes.test.ts` & `passkey-and-unlock.test.ts` & `http-and-scanner.test.ts` |
| `workspace.spec.ts` | Built `web/dist` boot across all 7 screens in light/dark + desktop/mobile, `pageerror = []`, zero overflow, CSS tab underline `getComputedStyle`, reload & Back | `boot-and-routes.test.ts` |

---

## Supply Chain & Security ([AGENTS.md](../../../AGENTS.md) Rules 1, 2, 7)

- **Added to [e2e/package.json](../../../e2e/package.json):** `puppeteer-core` (`26.0.0`, Apache-2.0, actively maintained by Chrome DevTools / Puppeteer team; same core version bundled by `chrome-devtools-mcp@1.15.0`) and `vitest` (`5.1.2`, MIT, matching [web/package.json](../../../web/package.json)). No `playwright`, `@playwright/test`, or `playwright-core`.
- **Host Chrome + DevTools CLI:** `/Applications/Google Chrome.app` (`158.0.8127.108`) and `chrome-devtools-mcp@1.15.0` (Apache-2.0).
- **CI gates:** `npm audit --omit=dev --audit-level=high` on `e2e/` alongside `web/` and `scanner/`; offline script tests in `scripts/devtools.test.sh` wired into [scripts/ci-local.sh](../../../scripts/ci-local.sh).
- **Prompt injection & secret isolation:** `live` checks in `scripts/devtools.sh` visit GET routes only, verify selectors/console/CSP without dumping untrusted job postings/emails, never load `.env` secrets into the browser, and pass `--no-usage-statistics --no-performance-crux --redactNetworkHeaders=true --isolated`.

---

## Acceptance Criteria

1. `@playwright/test`, `playwright`, `playwright-core`, and `e2e/playwright.config.ts` are removed; `e2e/npm test` runs cleanly on Vitest + `puppeteer-core` using Chrome without Playwright browsers.
2. Unused `householdPort` (`18150`) dual server is removed from `e2e/` server startup (keeping `household` mode available on `e2e/run-local.sh` if passed explicitly).
3. All unique browser invariants in the mapping table above (WebAuthn CTAP2 passkey, Lexical paste XSS + `/api/csp-report`, touch scroll vs swipe + `prefers-reduced-motion`, `boot.js` pre-paint `/assets/*.js` abort + density/44px checks, Light/Dark overflow across screens, real disk/SQLite persistence, CSRF + scanner contract) run and pass under `scripts/queue.sh bash -c 'cd e2e && E2E_PORT=18300 npm test'`.
4. `scripts/devtools.sh` (`doctor`, `local`, read-only `live`, `exec`) passes offline unit tests (`scripts/devtools.test.sh` via [scripts/ci-local.sh](../../../scripts/ci-local.sh)) and real `local` + read-only `live` smoke runs against Google Chrome.
5. `node e2e/make-icons.mjs` regenerates PNG icons cleanly using `puppeteer-core` + Chrome.
6. Zero PII/secrets (`scripts/pii-scan.sh`, `gitleaks`), `npm audit --omit=dev --audit-level=high`, `rust`/`web`/`scanner` checks, and `local-ci/gate` pass.

---

## Docs Impact

- [e2e/README.md](../../../e2e/README.md): document Vitest + Chrome `e2e/` runner (`E2E_PORT=18300 npm test`), `CHROME_PATH`, `E2E_SCREENSHOTS=1`, and `scripts/devtools.sh`.
- [scripts/queue.sh](../../../scripts/queue.sh), [README.md](../../../README.md), [CONTRIBUTING.md](../../../CONTRIBUTING.md), [docs/archive/specs/03-ux-frontend-redesign.md](../../../docs/archive/specs/03-ux-frontend-redesign.md): replace `npx playwright test` references with `e2e/` Vitest + `scripts/devtools.sh`.
- [project/ROADMAP.md](../../../project/ROADMAP.md) & [project/STATE.md](../../../project/STATE.md): update `EVO-17` summary from Lightpanda to Chrome DevTools (`chrome-devtools-mcp` + `puppeteer-core` + Vitest) and sync Linear [JOB-24](https://linear.app/yaaf-some/issue/JOB-24/evo-17-test-pyramid-rust-api-tests-vitest-ui-lightpanda-smoke-in-ci).
