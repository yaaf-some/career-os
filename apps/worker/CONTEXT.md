# Worker API & Crons (`apps/worker/`)

## Job
Cloudflare Worker (Hono 5 + D1 + Workers AI) serving the authenticated API, static SPA assets, discovery/extraction Crons, deterministic scoring, and verbatim tailoring.

## Read Scope
- `docs/architecture.md` (routes, request lifecycle, budgets)
- `docs/trust.md` (posting guard, prompt isolation, external data rules)
- `docs/costs.md` & `docs/runbooks/free-plan.md` (10 ms CPU / Neuron / D1 Free-tier guards)

## Invariants
- **Fail closed:** Every route and asset runs through `verifyAccess` (`src/access.ts`); missing config returns `503`. Writes require `X-CareerOS-Client: web`.
- **10 ms CPU & 50 subrequest caps:** Batch D1 calls (`db.batch()`), bound cron work per tick, and keep `createApp()` dependency-injected so unit tests run under Node.
- **Caching:** hashed build files and models are `private, immutable` (`src/security.ts`). The HTML fallback and unhashed files keep the default `must-revalidate`; `/api/` is `no-store`.
- **Evidence before claims:** Extraction quotes must match raw `jd_text`; tailoring (`src/tailor/`) uses zero model text and re-checks cited fact versions against D1 before approval or freeze.
- **Forward-only SQL:** `migrations/` must stay backward compatible with the prior deployed Worker version (`docs/runbooks/deploy.md`).

- **Typed API (ADR-039):** each file in `src/routes/` is one chained `new Hono<AppBindings>().get(...).post(...)` expression, and `src/routes/index.ts` chains them into `apiRoutes` and exports `AppType` (re-exported by `app.ts`, which the web imports). Adding a route group is one `.route('/', x)` line there and needs no owner review: `app.ts` (owner-reviewed, it holds the Access check and middleware order) mounts the whole chain behind that check, and `test/route-guard.test.ts` walks every registered route to prove each answers 401 without the assertion and each `/api` write answers 403 without the client header. Keep it chained (a separate `app.get(...)` statement loses the type). Validate `query`/`param` input with `validate()` from `lib/http.ts` and JSON bodies with `parseBody`; both give the same `{error, code: 'INVALID_REQUEST'}` 400. `pnpm --filter @career-os/worker types` emits the declarations the web app reads (`dist/types`, git-ignored).

## Write Scope
- Handlers in `src/routes/`, domain logic in `src/{discovery,extract,guard,intake,mail,scoring,tailor,usage}/`, SQL in `migrations/`, tests in `test/`.
- Edits to `src/{access,env,security,csrf,app}.ts`, `src/guard/*`, `migrations/*`, or `../web/cloudflare.config.ts` (the Worker's one Cloudflare config, ADR-042) are owner-gated (CODEOWNERS, `ADR-041`).

## Verification Gate
```sh
pnpm lint && pnpm --filter @career-os/worker typecheck && pnpm --filter @career-os/worker test && pnpm --filter @career-os/web build && pnpm --filter @career-os/web build:check
```

## WaterLine pending haul (S9-24/25)
`GET /api/catch-box`, `POST /api/catch-box/:id`, and
`POST /api/catch-box/:id/resolve` operate on the internal, bounded settings key
`waterline_catch_box`, not the unbounded Inventory. Four distinct eligible
job IDs at most, each with an occurrence UUID. Duplicate stow returns the held
occurrence before re-admission checks; new admission verifies the exact validated
profile/config and job snapshot inside its conditional write; generic settings PUT cannot
replace this array. The conditional insert and audit share one D1 batch.
Resolution requires the exact captured occurrence and gates shortlist/pass and audit
on that membership, freeing only that occurrence in the same batch. Historical
audit receipts make same-action retries idempotent without resolving a later re-stow;
opposite stale decisions conflict. Ordinary board triage also
removes a held ID atomically. Stale/noneligible jobs do not appear in the haul
or consume capacity. No migration 0022 is needed (the earlier sea-chest branch
was designed for unbounded permanent find history, not a pending catch box).
`test/catch-box.test.ts` covers contention, retry, stale IDs, capacity,
rollback, re-stow/receipt, admission races and unrelated jobs; route-guard tests cover authentication and CSRF.
