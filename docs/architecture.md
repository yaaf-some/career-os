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
| Schema | `worker/migrations` | Numbered, append-only SQL |
| Web app | `web/` | React 19, TanStack Router/Query; built to `web/dist` |
| Infra | `infra/` | OpenTofu: Access app + policy, WAF rate limit |
| Delivery | `.github/workflows` | `ci.yml` (gate) and `deploy.yml` (main) |

## Request lifecycle

1. WAF rate limit counts the request (per colo + IP).
2. Access authenticates the owner and adds the signed assertion.
3. The Worker verifies signature, issuer, AUD, expiry and email. Failure stops here.
4. `/api/*` is handled by routes; anything else is served from static assets with SPA fallback.
5. Security headers are applied on the way out; API responses are `no-store`.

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
