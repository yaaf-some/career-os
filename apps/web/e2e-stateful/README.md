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
pnpm --filter @career-os/web exec playwright test --config=playwright.stateful.config.ts --grep 'S9-24/25 persisted catch' --retries=0
```

The first test preserves the baseline flow (green at b67e04d9): reduced-motion catch, actual same-ID
keep in Worker tracker, deterministic cover draft with a citable synthetic fact,
same role and draft after reload and in an independent browser context. A same-title second company cannot acquire the
application or draft.

The second reproduces the previously red S9-24/25 contract as a working opt-in
preview (`?catchBox=1`): stow two distinct real IDs, return, reload, open the
first held note in another independent browser context, resolve the first in
the haul, draft its letter, let the second go, and reread the first draft after
reload. This is deliberately not the default stateless demo configuration.

## S9-24/25 contract

On b67e04d9 the second test was red: no stow action existed, and the haul was
only a station even after return/reload. The new dedicated authenticated API
stores IDs in the existing settings table. The older unbounded sea-chest history
branch and migration 0022 are not reused because Inventory is not the bounded
pending haul.
One internal settings row, `waterline_catch_box`, stores ordered job IDs and
per-stow occurrence UUIDs (maximum four). Never accept a generic overwrite from a
client: that can lose another device's catch. A dedicated authenticated API
supports:

- GET catch box: returns authoritative stored job IDs and occurrence UUIDs; the UI resolves actual
  roles and employers from the Worker job list or direct job read. IDs are
  references, not new fictional jobs.
- Stow a caught job ID: validate it is a current eligible, unkept job; insert
  idempotently and atomically subject to four distinct IDs. A fifth distinct
  catch must return a stable full-box result without changing stored state.
  Idempotent retry of an already held job returns that occurrence even after a
  profile change. A new admission compares the exact validated profile and job
  snapshot inside the SQL write; racing edits conflict instead of admitting a
  different role. Two concurrent clients may not overwrite or exceed the cap. Never generate a
  persisted entry merely from opening the board or haul.
- Resolve a held ID: keep or let go through existing triage semantics and remove
  exactly that occurrence UUID in the same transactional mutation/audit. A delayed
  same-decision retry returns the historical receipt, not a later re-stow. An
  opposite stale decision conflicts without touching the new catch. A transient error
  must not lose the catch. Define stale/removed job handling without inventing
  evidence or exposing a phantom listing.
- The UI acknowledges only after a durable stow result and permits returning
  from sea, reloading and using another browser. Haul opens **only** held IDs.
  Existing accessible Jobs/Inventory remains independent of the haul. A stale
  note/report dismisses upon conflict and refreshes the actual haul, jobs and tracker.

Worker unit tests cover four distinct IDs, contending requests, the fifth refusal,
duplicate retry, competing decisions, stale IDs and injected transaction failures.
Browser tests cover two real held IDs across return/reload and a separate browser
context, same-ID keep/draft, unrelated job isolation and let-go. The separate stale-note/report test uses two independent browser contexts and
verifies explicit conflicts, closure and authoritative empty haul without a phantom.

Actual local D1 runtime check (existing pinned Miniflare, no remote bindings):

```sh
pnpm --filter @career-os/worker exec vite build --ssr test/catch-box-miniflare.ts --outDir dist --emptyOutDir=false
node apps/worker/dist/catch-box-miniflare.js
```

This creates the actual migrated schema in an ephemeral local D1 binding, runs actual
Hono route requests including concurrent stows and resolves, old occurrence retries after
restore/re-stow and injected transaction rollback. It is not a deployed D1 or device test.
