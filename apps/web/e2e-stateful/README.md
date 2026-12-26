# Stateful WaterLine acceptance (local only)

The default browser suite uses the stateless demo. It cannot prove a triage, draft,
or catch survives a reload. This separate harness builds the actual SPA with demo
mode explicitly off and intercepts its **real** same-origin typed RPC requests in
Playwright. Each test creates a fresh migrated SQLite-backed FakeD1 and runs the
actual Hono Worker routes with a synthetic signed Access JWT. There are no
Cloudflare bindings, real credentials, AI calls, paid services, or external browser
requests. The static server is loopback only. This is a Worker-route/in-memory
SQLite integration check, not a physical iPhone or deployed D1 test.

Run from the checkout with locked dependencies installed:

```sh
pnpm --filter @career-os/web exec playwright test --config=playwright.stateful.config.ts --grep 'existing stateful flow' --retries=0
pnpm --filter @career-os/web exec playwright test --config=playwright.stateful.config.ts --grep 'missing S9-24/25 contract' --retries=0
```

At b67e04d9, the first is green: reduced-motion catch, actual same-ID
keep in Worker tracker, deterministic cover draft with a citable synthetic fact,
same role and draft after reload and in an independent browser context. A same-title second company cannot acquire the
application or draft.

The second is **intentionally red**, separate from normal CI: the boat returns and
reloads, but the haul has no persisted catch. It reads and closes the report
because the current game offers no stow action. It does not fabricate a stateful
demo or assert that the current direct catch-to-keep path is the completed S9
voyage.

## S9-24/25 proposed contract (not implemented)

The only existing settings write keys are home_location_area, travel_mode and
hints_shown. Stage's caught/fates maps are ephemeral React state. Haul leans in
without a report. No API stores a caught job ID, so an exact catch-return-keep
acceptance cannot be green until production implements this contract.

Use one internal settings row, for example `waterline_catch_box`, with a version
and ordered job IDs (maximum four). Never accept a generic overwrite from a
client: that can lose another device's catch. A dedicated authenticated API
should support:

- GET catch box: returns authoritative stored IDs with current role, employer
  and permitted fit classification. IDs are references, not new fictional jobs.
- Stow a caught job ID: validate it is a current eligible, unkept job; insert
  idempotently and atomically subject to four distinct IDs. A fifth distinct
  catch must return a stable full-box result without changing stored state.
  Two concurrent clients may not overwrite or exceed the cap. Never generate a
  persisted entry merely from opening the board or haul.
- Resolve a held ID: keep or let go through existing triage semantics and remove
  exactly that ID in the same transactional mutation/audit. A transient error
  must not lose the catch. Define stale/removed job handling without inventing
  evidence or exposing a phantom listing.
- The UI acknowledges only after a durable stow result and permits returning
  from sea, reloading and using another browser. Haul opens **only** held IDs.
  Existing accessible Jobs/Inventory remains independent of the haul.

Acceptance: four distinct IDs stowed, duplicate idempotent, fifth refused,
separate browser sees the same ordered IDs after reload, no unrelated
applications or drafts, same-ID haul report, keep one atomically, remaining
three intact, letter sourced only from that job's factual requirements, return
and reread after reload. Exercise simultaneous stows, retries, stale postings
and injected DB failures. Add genuine local D1/Miniflare checks for conditional
SQL and transaction semantics before claiming deployed D1 equivalence.
