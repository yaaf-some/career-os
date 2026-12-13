# Worker API & Crons (`apps/worker/`)

## Job
Cloudflare Worker (Hono 5 + D1 + Workers AI + Email Routing) serving the authenticated API, static SPA assets, discovery/extraction/mail Crons, deterministic scoring, and verbatim tailoring.

## Read Scope
- `docs/architecture.md` (routes, request lifecycle, budgets)
- `docs/trust.md` (posting guard, prompt isolation, external data rules)
- `docs/costs.md` & `docs/runbooks/free-plan.md` (10 ms CPU / Neuron / D1 Free-tier guards)

## Invariants
- **Fail closed:** Every route and asset runs through `verifyAccess` (`src/access.ts`); missing config returns `503`. Writes require `X-CareerOS-Client: web`.
- **10 ms CPU & 50 subrequest caps:** Batch D1 calls (`db.batch()`), bound cron work per tick, and keep `createApp()` dependency-injected so unit tests run under Node.
- **Evidence before claims:** Extraction quotes must match raw `jd_text`; tailoring (`src/tailor/`) uses zero model text and re-checks cited fact versions against D1 before approval or freeze.
- **Forward-only SQL:** `migrations/` must stay backward compatible with the prior deployed Worker version (`docs/runbooks/deploy.md`).

## Write Scope
- Handlers in `src/routes/`, domain logic in `src/{discovery,extract,guard,intake,mail,scoring,tailor,usage}/`, SQL in `migrations/`, tests in `test/`.
- Edits to `src/{access,env,security,csrf,app}.ts`, `src/guard/*`, `migrations/*`, `../web/cloudflare.config.ts` (the Worker's one Cloudflare config, ADR-042), or `CONTEXT.md` are owner-gated (CODEOWNERS, `ADR-041`).

## Verification Gate
```sh
pnpm lint && pnpm --filter @career-os/worker typecheck && pnpm --filter @career-os/worker test && pnpm --filter @career-os/web build && pnpm --filter @career-os/web build:check
```
