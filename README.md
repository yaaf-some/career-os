# career-os

A single-user job-search operating system that runs entirely on Cloudflare's free tier, built as a reference for cloud-native architecture, zero-trust access and DevOps practice.

```
 browser ──► Cloudflare edge ──► WAF rate limit ──► Access (owner only, MFA/IdP)
                                                        │ signed JWT
                                                        ▼
                                   Worker (Hono, TypeScript)  ── verifies JWT again
                                     │        │         │
                                static SPA   D1 (SQLite)  Workers AI / Cron (next phases)
```

| Concern | Choice |
|---|---|
| Compute | Cloudflare Workers (Hono, standard Web APIs: portable) |
| Data | D1 (plain SQLite; schema is portable) |
| Identity | Cloudflare Access, single owner, + in-Worker JWT verification (fail closed) |
| Edge security | WAF rate limiting, strict CSP/HSTS headers, `workers.dev` disabled |
| IaC | OpenTofu (`infra/`): Access app + policy, WAF rules |
| CI/CD | GitHub Actions: typecheck, test, audit, secret scan, workflow audit, `tofu validate`, single `CI Gate`; deploy from `main` |
| Decisions | ADRs in `docs/adr/`, operations in `docs/runbooks/` |

Design and trade-offs: [`docs/architecture.md`](docs/architecture.md) · What it costs: [`docs/costs.md`](docs/costs.md) · Migration decision: [`ADR-017`](docs/adr/ADR-017-cloudflare-workers-migration.md) · How the agents' work holds up: [`docs/agent-metrics.md`](docs/agent-metrics.md).

## Repository layout

```
worker/   Worker API (Hono) + D1 migrations + tests
web/      React PWA, served by the Worker as static assets
infra/    OpenTofu: Access, WAF
docs/     charter, architecture, ADRs, runbooks
```

## Develop

```sh
cd web    && npm ci && npm run build     # the Worker serves web/dist
cd worker && npm ci && npm test          # typecheck: npm run typecheck
```

Deploying and operating it: [`docs/runbooks/`](docs/runbooks/README.md).

> **Status:** Phase 1 (platform, identity, delivery) is in place. The API surface for jobs, discovery, AI scoring and tailoring is ported feature by feature in later phases; until then the web app has no data endpoints. The previous self-hosted Rust/Docker implementation is in git history before ADR-017.
