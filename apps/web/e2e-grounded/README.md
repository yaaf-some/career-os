# Grounded career report acceptance (synthetic only)

Run from the checkout with its pinned dependencies:

    pnpm --filter @career-os/web exec playwright test --config=playwright.grounded.config.ts --retries=0
    (cd apps/worker && ../web/node_modules/.bin/vite build --ssr test/grounded-miniflare.ts --outDir dist --emptyOutDir=false && node dist/grounded-miniflare.js)

The D1 command is required in Worker CI.

The browser harness builds the actual non-demo SPA, routes its typed same-origin RPC requests to the actual Hono Worker with a synthetic signed Access JWT and a fresh migrated SQLite FakeD1, and prevents external requests. The independent Miniflare command tests the same seed and route handlers against an actual ephemeral local D1 binding. No remote account, real posting/profile, inference, deploy or new dependency. Two same-title fictional employers are intentionally distinct. The tests follow direct Board and Inventory without fishing, an actual visible float and Wet Note, keep and verified draft, return to a live shared wharf on the same canvas and the projected desk; a supported source edit retaining every old quote and separate browser then verify invalidated evidence, absence of stale claims, rejection of a new unsupported letter and retention of the saved one. Non-demo pose diagnostics are intentionally unavailable; the shipping demo continuity suite separately checks exact controller poses.
