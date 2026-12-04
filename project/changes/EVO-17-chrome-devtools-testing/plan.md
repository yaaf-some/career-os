# EVO-17 Plan · Chrome DevTools Test Pyramid (`chrome-devtools-mcp` + Vitest + `puppeteer-core`)

**Spec:** [spec.md](spec.md). **Status:** Proposed — stop for owner approval before editing `scripts/`, `e2e/`, `crates/`, or `web/`.

Execute in small PRs (each gated cleanly by `scripts/ci-local.sh` and checked with `scripts/pii-scan.sh`; run heavy checks through `scripts/queue.sh` and `CARGO_TARGET_DIR=~/Library/Caches/career-os-target/slot-a`).

---

## PR 1: `chrome-devtools-mcp` Wrapper (`scripts/devtools.sh`), Shared `node26.sh`, and CI Script Hook

*(Note: Host already has `/Applications/Google Chrome.app` `158.0.8127.108`, `chrome-devtools-mcp@1.15.0`, and bundled skills in `~/.agents/skills/`.)*

- [ ] **1.1 Extract `scripts/lib/node26.sh`:** move `pin_node_26_path` and `require_node_26` out of [scripts/ci-local.sh](../../../scripts/ci-local.sh) so `ci-local.sh` and `scripts/devtools.sh` share one tested Node 26 helper.
- [ ] **1.2 Add `scripts/devtools.sh`:** bash 3.2 script wrapping `chrome-devtools` CLI (`1.15.0`) with:
  - Forced privacy/safety flags: `--isolated`, `--no-usage-statistics`, `--no-performance-crux`, `CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1`, `--categoryWebauthn=true`, `--categoryPwa=true`, `--redactNetworkHeaders=true`, plus `--executablePath` (`find_chrome_bin` supporting Google Chrome stable, Canary/Beta, or Playwright Chrome for Testing fallback).
  - Subcommands:
    - `doctor`: checks Node 26, `chrome-devtools`, Chrome binary, and runs `chrome-devtools status`.
    - `local [--port 18100] [--headed] [--no-seed] [--no-server] [--lighthouse] [--screenshots]`: refuses live ports (`8080`, `8787`), boots [e2e/run-local.sh](../../../e2e/run-local.sh) + [e2e/seed.sh](../../../e2e/seed.sh), tests `/readyz` + core routes in Desktop (`1280x800`) and Mobile (`390x844x2,mobile,touch`) + Light/Dark via `emulate`, verifies zero `list_console_messages --types error` and zero `cspviolationreport` requests, optional `lighthouse_audit`, always calls `stop` + kills server on `EXIT`.
    - `live [--url https://...] [--headed] [--screenshots]`: strictly read-only check against Tailscale `:8080` (`tailscale serve status --json`), tests `/readyz` + GET routes in Light/Dark & Desktop/Mobile with console/CSP error checks, prints zero job/email/PII strings, never clicks mutating controls.
    - `exec [--sessionId UUID] <chrome-devtools args...>`: interactive wrapper for agent-driven live tests and debugging.
- [ ] **1.3 Add `scripts/devtools.test.sh` & update [scripts/ci-local.sh](../../../scripts/ci-local.sh):** test `find_chrome_bin`, `resolve_live_url`, live-port guards (`8080`/`8787`), safe flags forwarding, and fake `local`/`live` cleanup paths offline; run `scripts/*.test.sh` and `scripts/lib/*.sh` syntax checks in `check_scripts`.
- **Verify:** `bash -n scripts/*.sh scripts/lib/*.sh`, `scripts/ci-local.test.sh`, `scripts/devtools.test.sh`, `scripts/devtools.sh doctor`, real `scripts/queue.sh bash scripts/devtools.sh local --screenshots`, real `bash scripts/devtools.sh live --screenshots`, `scripts/pii-scan.sh origin/main`.

---

## PR 2: Replace Playwright Harness & Rewrite `e2e/` onto Vitest + `puppeteer-core`

- [ ] **2.1 Update [e2e/package.json](../../../e2e/package.json) & lockfile:** remove `@playwright/test` (`1.65.1`) / `playwright` / `playwright-core` and `install-browser`; add pinned `"puppeteer-core": "26.0.0"`, `"vitest": "5.1.2"`, and `"typescript": "7.0.2"` (matching `web/`), plus `"scripts": { "test": "vitest run", "typecheck": "tsc --noEmit" }` and `npm audit --omit=dev --audit-level=high`.
- [ ] **2.2 Update [e2e/make-icons.mjs](../../../e2e/make-icons.mjs):** migrate from Playwright `chromium.launch()` to `puppeteer-core` launching `/Applications/Google Chrome.app` (`CHROME_PATH` fallback).
- [ ] **2.3 Create `e2e/vitest.config.ts`, `e2e/tsconfig.json`, and shared harness `e2e/lib/chrome.ts` + `e2e/lib/server.ts`:**
  - `server.ts`: single `e2e/run-local.sh` lifecycle (no unused `householdPort` `18150` dual boot), waits for `/readyz` `200`, provides `api(path, init)` adding `'X-CareerOS-Client': 'e2e'` and `rawFetch(path, init)` (for testing missing header / cross-site `403`).
  - `chrome.ts`: launches Google Chrome once per test file/suite via `puppeteer-core` (`headless: true`, `--no-sandbox` only when needed), wraps viewport presets (`desktop` `1280x800`, `mobile` `390x844` `isMobile: true, hasTouch: true, deviceScaleFactor: 2`), `emulateColorScheme` / `emulateReducedMotion`, `expectNoSidewaysScroll`, `withCdpSession` (`WebAuthn` + touch gestures), `pageerror`/`console.error`/`/api/csp-report` tracking, `waitForSelectorVisible`, and failure-only (or `E2E_SCREENSHOTS=1`) screenshots to `e2e/artifacts/`.
- [ ] **2.4 Port & consolidate all 15 specs cleanly (zero lost unique coverage):**
  1. `e2e/specs/http-and-scanner.test.ts` (no browser: CSRF `403`, missing `X-CareerOS-Client`, `scanner` `/fetch-description` & `/backfill-descriptions`, `/sw.js` & `/` CSP headers, `/api/alerts/*`, `/api/mail/status`, `/api/sync/mail` `409`, `/api/files`, `/manifest.webmanifest` + PNG icon types).
  2. `e2e/specs/boot-and-routes.test.ts` (`workspace` 7-route Desktop/Mobile + Light/Dark boot & tab transition, `alerts-mail` preference persistence across reload, `unit-10` `boot.js` pre-paint `/assets/*.js` abort & `compact` vs `>=44px` coarse density height, `Control+k` palette jump, CalDAV card smoke, mobile dock/More nav).
  3. `e2e/specs/passkey-and-unlock.test.ts` (`setup-passkey`: CDP `WebAuthn.enable` + `addVirtualAuthenticator` on `http://localhost:<port>`, `UNLOCK_REQUIRED`, `/settings?edit=mail` unlock-over-sheet, `Escape` closing sheet & clearing query param, desktop right-edge layout, mobile no overflow).
  4. `e2e/specs/touch-and-triage.test.ts` (`basics` drag & HTML strip, `unit-1` touch drop-dock vs horizontal `Input.synthesizeScrollGesture` swipe, mouse drag, quick-add duplicate, URL filters + Back, bulk/archive-restore, `unit-5` mouse flick + glow/badge opacity, `Input.dispatchTouchEvent` vertical scroll vs swipe lock, `prefers-reduced-motion`, `44px` tap floor, undo-after-send clearing `application_stage`, desktop split-pane keyboard nav).
  5. `e2e/specs/editor-paste-and-print.test.ts` (`unit-4` real Lexical `[contenteditable]` `ClipboardEvent('paste')` XSS HTML test under Trusted Types `editor-paste` with zero `/api/csp-report`, `AI_DEMO_MODE` tailor + SQLite versions, `#print-root` sync print; `unit-7` real disk `$CAREER_OS_DATA_DIR` `.md` + SHA-256 CRUD & print).
  6. `e2e/specs/live-crud-and-layout.test.ts` (`unit-2` overview/fit CRUD + delete `404`; `unit-3` timeline/contacts/next-step/draft keep; `outside-writes` tests 1 & 3 mail-draft `409` until `EVO-27b` removes `outside-writes`; `unit-6` rules YAML round-trip & sticky `rules-save-bar` `inViewport`; `unit-8` sources CRUD & long-token wrapping; `unit-9` `datetime-local` browser-TZ snooze + once-only `.confetti-piece` + funnel).
- [ ] **2.5 Delete obsolete Playwright files:** remove `e2e/playwright.config.ts` and all 15 old `e2e/specs/*.spec.ts` files (and delete `e2e/node_modules` Playwright leftovers + regenerate clean `e2e/package-lock.json`).
- **Verify:**
  - `cd e2e && npm ci --no-audit --no-fund && npm audit --omit=dev --audit-level=high && npm run typecheck`
  - `node e2e/make-icons.mjs` (verify icons stay valid and clean in `git diff` if unchanged)
  - `scripts/queue.sh bash -c 'cd e2e && E2E_PORT=18300 npm test'` (all tests green, check elapsed time!)
  - `scripts/queue.sh bash -c 'cd web && npm test && npm run build'`
  - `scripts/ci-local.sh --pr N` (`security`, `scripts` green; also verify `e2e/` via `scripts/queue.sh`)

---

## PR 3: CI / Docs Sync & Archive (`EVO-17`)

- [ ] **3.1 Update [scripts/ci-local.sh](../../../scripts/ci-local.sh) (if desired):** decide whether `e2e/` changes trigger `e2e` (`npm run typecheck && E2E_PORT=18300 npm test`) in `local-ci/gate` or stay an explicit `scripts/queue.sh` check alongside `devtools.sh`.
- [ ] **3.2 Update docs & backlog:**
  - Update [e2e/README.md](../../../e2e/README.md), [scripts/queue.sh](../../../scripts/queue.sh), [README.md](../../../README.md), [CONTRIBUTING.md](../../../CONTRIBUTING.md), [docs/specs/03-ux-frontend-redesign.md](../../../docs/specs/03-ux-frontend-redesign.md), and [project/evolution.md](../../../project/evolution.md).
  - Run `rg -n 'playwright' crates/ web/ e2e/ scripts/ docs/` to ensure zero active Playwright code/docs remain (outside historical `docs/adr/` and `project/changes/archive/`).
  - Note optional local disk cleanup for owner: `rm -rf ~/Library/Caches/ms-playwright` after PR 2 passes.
- [ ] **3.3 Verify & archive:** run `project-verify-archive`, update [project/STATE.md](../../../project/STATE.md), and close Linear [JOB-24](https://linear.app/yaaf-some/issue/JOB-24/evo-17-test-pyramid-rust-api-tests-vitest-ui-lightpanda-smoke-in-ci) after owner approval.
