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
- **Duplicate intake:** a concurrent canonical-key insert is treated like any certain duplicate. Pasted posting text fills only a missing description through the existing guarded evidence invalidation; a winner’s existing text is never overwritten. Only the canonical-key uniqueness error is handled as a race; unrelated write failures propagate. Actual local D1 acceptance exercises these outcomes.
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

## Compact job findings (S4-01 / #573)
`GET /api/jobs/:id/fit` reads job text, extracted requirements, newest fit, current config/facts and override in one D1 batch (six SELECTs, zero writes/model calls). `brief.findings` is a versioned projection for the game report: stable job/requirement IDs, raw quote and current UTF-16 offset, direct posting URL, one citable fact/version and one explicit gap, plus the deterministic letter lead. Stale quotes are excluded from both strip and report; missing/partial/unchecked evidence and score-input freshness are separate states (same engine/profile/facts, latest extraction timestamp and override flag parity as scoring). Supported description/title edits (manual, duplicate intake, board and feed refresh) invalidate current extract/signals in the source transaction, preserve historic fit/drafts, and require fresh extraction before a new draft or fit result. Scoring reads source metadata and extraction rows/signatures in the same batch, guards the append against that exact generation, and mirrors the score only if that result was committed. Letter/CV insertion guards the source/generation and fact versions used; old saved drafts are superseded only after a new guarded insert inside the same D1 batch. In-flight completions bind exact title/text, and the operator echoes the current queue input hash for edited IDs; unchanged legacy operator submissions remain supported. A surviving legacy quote does not prove every part of a posting is unchanged, and a requirement's years are not verified by a skill fact. New letter/CV/prep inputs recheck the current posting; existing saved documents are not removed. `test/tailor/findings.test.ts` replays fictional golden postings offline; `test/scoring/wiring.test.ts` tests raw spans, changed posting, stable identity, read budget. The grounded-miniflare test reuses the pinned local D1 runtime and the same fixture as the stateful browser suite to test exact provenance, saved draft retention and source-edit refusal. No deployment or production-model benchmark implied by those checks.

The optional `/api/catch-box` uses a single existing settings key with up to four unique pending job IDs and immutable request/occurrence receipts in audit. A fresh note captures its indexed decision/removal event generation before Stow is enabled; a delayed or previously refused request must not cross that generation. Exact-occurrence resolution and ordinary triage/removal cleanup are transactional; retrying an old receipt cannot recreate a catch, and pending holds do not silently disappear on score change. No new migration or inference.
