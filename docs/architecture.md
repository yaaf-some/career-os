# Architecture

## Shape

```
Browser ─► Cloudflare edge ─► WAF rate limit ─► Access ─► Worker ─► D1
                                  (zone rules)   (owner)   │  ├─► static assets (web/dist)
                                                           │  └─► Workers AI / Cron (phase 3)
```

One Worker, one database, one hostname. `run_worker_first` routes every request, assets included, through the Worker so that identity is verified once, in one place, for everything.

## Components

| Component | Where | Notes |
|---|---|---|
| Worker API | `worker/src` | Hono; `createApp()` is dependency-injected so tests run under plain Node |
| Access verification | `worker/src/access.ts` | `jose`; cached JWKS; fail closed |
| Security headers | `worker/src/security.ts` | CSP, HSTS, etc. on every response |
| Scoring engine | `worker/src/scoring` | Pure: gates, then a four-part integer rubric (35/25/25/15), `ENGINE_VERSION` pinned by a golden-set test (`worker/test/scoring`, synthetic data only). Not wired to a route yet |
| Schema | `worker/migrations` | Numbered, forward-only SQL: 0001 baseline, then 0002-0005 for the ADR-024 model (signals, fit results, fact bank, documents, collection and operations). Tests include a drill that migrates a database already holding data |
| Web app | `web/` | React 19, TanStack Router/Query; built to `web/dist` |
| Infra | `infra/` | OpenTofu: Access app + policy, WAF rate limit, zone hardening (TLS 1.2 floor, 0-RTT off, HTTPS redirect, HSTS, DNSSEC, null SPF and DMARC) |
| Delivery | `.github/workflows` | `ci.yml` (gate), `infra.yml` (PR plan; reusable), `deploy.yml` (reusable) `release.yml` (main: Infra when `infra/` changed, then Deploy, then Conformance), `conformance.yml` and `drift.yml` (read-only, scheduled) |

## Request lifecycle

1. WAF rate limit counts the request (per colo + IP).
2. Access authenticates the owner and adds the signed assertion.
3. The Worker verifies signature, issuer, AUD, expiry and email. Failure stops here.
4. `/api/*` is handled by routes; anything else is served from static assets with SPA fallback.
5. Security headers are applied on the way out; API responses are `no-store`.

## API (phase 2)

All routes sit behind the Access check. Writes also need the `X-CareerOS-Client: web` header (a cheap CSRF guard: cross-site forms cannot set it, and CORS is never enabled). Bodies are validated with zod, capped at 64 KiB, and errors are `{error, code}`.

| Route | Purpose |
|---|---|
| `GET /api/jobs`, `POST /api/jobs` | List ranked by score, up to 500 a page, each job with its application's `stage` and no posting text (`{jobs, total}`); quick-add with canonical-URL dedupe (`{job, duplicate, descriptionResult}`) |
| `GET /api/jobs/:id`, `PUT /api/jobs/:id/description` | One job with its posting text and application (`{job, application}`); set the posting text |
| `POST /api/triage/:id` | shortlist / skip / blacklist / restore; shortlisting creates the application, and restore (the undo) removes it again while it is untouched (still shortlisted, never applied, no follow-up, no notes) |
| `GET`/`PATCH /api/tracker` | Pipeline entries; stage, follow-up, notes. Moving back to `shortlisted` (undoing a send) clears `applied_at` |
| `GET`/`POST /api/sources`, `PATCH /api/sources/:id` | Job-board sources (https only) |
| `GET /api/settings`, `PUT /api/settings/:key` | Whitelisted, validated settings |
| `GET /api/today`, `GET /api/sync-runs` | Today: follow-ups due within a day and the openings waiting for a decision (`date`, `followUpsDue`, the best five `openings` and `openingsTotal`); run history |
| `GET /api/jobs/:id/signals` | Read-only. The job's role family, its code-extracted signals (`kind`, verbatim `phrase`, `charOffset`) and its requirements (`level`, `skill`, `years`, verbatim `quote`, `charOffset`), plus the extraction state (`extraction`, null until a run has seen the job) |
| `POST /api/extract/run` | Owner-triggered extraction batch, at most 20 postings (`{limit?}`). Returns the run summary (counts, dropped items, model calls, and `stoppedFor` when the budget, the kill switch or a missing AI binding stopped the model step). Audited as `extract.run` |

Every mutation is one `db.batch()` (atomic) that also appends an `audit_log` row and, for jobs, a `job_events` row. `POST /api/sources/scan` returns 501 until discovery (phase 3). Routes for tailoring, profile, mail and calendar do not exist yet and return a JSON 404.

### Extraction flow (`worker/src/extract/`)

Run by `runExtraction(env, {limit})`. No `scheduled` handler calls it yet: the Cron wiring is pending.

1. **Pick.** Up to 20 jobs with posting text and no `extraction_runs` row at the current `EXTRACT_ENGINE_VERSION`, or still at `signals` (their model step was skipped).
2. **Signals and role family (code, no model).** `signals.ts` matches patterns over the raw posting (demo, proof of concept, discovery calls, presentations, travel percentage, quota, on-call, runbooks, agent wording, years of experience, degree wording, work authorisation, clearance, workplace, pay range), at most 3 matches per kind. Each row stores the verbatim phrase and its offset into `jobs.jd_text`. Role family is `customer_facing` when the title names a sub-family, else `platform`.
3. **Requirements (Workers AI, `ai.ts`).** The posting goes in a block whose tag carries a fresh random nonce, so posting text cannot close it. The model has no tools, and the reply must be JSON (`response_format` JSON mode). Model: `@cf/meta/llama-3.1-8b-instruct`. A malformed or truncated reply gets one retry, then the job is marked `ai_failed`. Up to 4 model calls per invocation.
4. **Evidence check (`quotes.ts`, ADR-022).** A quote is kept only if it occurs in the posting after whitespace normalisation (case-sensitive). The stored quote and offset are the raw span from `jd_text`. Items that fail the item schema or the check are counted (`dropped_malformed`, `dropped_unsupported`) and never stored.
5. **Budget.** Each attempt reserves an estimated token count against a constant daily cap (80,000 tokens, `DAILY_TOKEN_CAP`). At 80% the model step stops, the signals are kept, and the job stays `signals` for a later run. The `budget.kill_switch` for today also stops it. Every attempt writes an `ai_audit` row (task `jd-extract@v1`, tier `workers-ai`, model, tokens, latency, outcome, no prompt or reply) and bumps `usage_daily` (`ai_calls`, `ai_tokens`).

Tables: `job_signals` (migration 0002, plus `engine_version`), `extraction_runs` (the processed marker, status `signals`, `complete` or `ai_failed`, with the counts) and `job_requirements` (migration 0007).

## Free-tier budget

| Limit | Effect on design |
|---|---|
| 100k requests/day | Ample for one user; assets also go through the Worker |
| 10 ms CPU per invocation | Keep handlers I/O-bound; chunk scans across cron runs; no heavy parsing in the request path |
| 50 subrequests/request | Batch D1 calls with `db.batch()`; scan a few boards per run |
| 5 Cron Triggers | One scheduled handler dispatches by cron expression |
| D1 daily row read/write caps (enforced) | Index every query; paginate; avoid full scans |

## Portability

Standard `Request`/`Response`, Hono, plain SQLite SQL, and OpenTelemetry-friendly structured logs. Cloudflare-specific pieces (D1, assets, Workers AI, Cron) are accessed through bindings in one place so they can be swapped.

## Observability

Workers observability (logs + traces) is on. Logs are structured JSON with an `event` field (`access_denied`, `readyz_failed`, …) and never contain tokens, emails beyond the allowed owner, or posting text.
