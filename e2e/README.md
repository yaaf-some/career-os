# e2e — smoke suite

Nine checks, two files, about a minute. This is the alarm that says the app still works, not a
description of how it looks.

The old Playwright suite asserted every screen in detail. That was right when the client was the
product; it is not any more. Thirty-four browser assertions on a single-user app nobody is redesigning
cost more to maintain than they caught, so the detail tests were deleted and the contract-level ones
kept.

## What runs

| File | Covers |
|---|---|
| `specs/boot-and-routes.test.ts` | all seven core routes render in light and dark, no console errors, no horizontal overflow; a job detail opens, saves a stage, survives reload; Settings shows unconfigured Mail/Alerts/CalDAV; `boot.js` applies density and palette before paint |
| `specs/http-and-scanner.test.ts` | cross-site and header-less writes get 403; the scanner's description contracts; `/sw.js` is push-only under a strict CSP; status endpoints expose no credentials and return 409 unconfigured; `/api/files` and the PWA manifest |

## Running it

```bash
cd e2e && npm test          # starts its own server, then tears it down
```

`lib/server.ts` boots a throwaway instance through `run-local.sh` on `E2E_PORT` (default 18100) with a
scratch database, `AI_DEMO_MODE`, and the scheduler off. Your live app is never touched. `lib/chrome.ts`
drives the real Google Chrome over CDP — no bundled browser download.

Build the web app first: `cd web && npm run build`. The throwaway server serves `web/dist`.

## What is deliberately not tested here

Visual detail, copy, and per-screen flows. Those change for design reasons, and a failing test that
means "the button moved" trains people to ignore the suite. Visual checks are manual: desktop and a real
iPhone, light and dark. The design contract itself is enforced by unit tests in `web/src/__tests__/`
(`uiContract.test.ts`, `tokenContrast.test.ts`), which run in `npm test` and cost nothing.
