# career-os

A single-user job-search operating system running entirely on Cloudflare's Free Tier (`$0/mo`), built as a reference for cloud-native architecture, zero-trust security, and agentic SDLC practice.

```
 browser ─► Cloudflare edge ─► WAF rate limit ─► Access (owner passkey / service token)
                                                        │ signed JWT
                                                        ▼
                                  Worker (Hono 5, TS)  ─┴─ re-verifies JWT (fail closed)
                                    │        │         │
                               React PWA   D1 (SQLite) Workers AI + Discovery/Mail Crons
```

| Concern | Choice |
|---|---|
| Compute | Cloudflare Workers (`apps/worker/`: Hono 5, TypeScript, standard Web APIs) |
| Frontend | `apps/web/`: React 19, Vite 8, TanStack Router/Query, plain `oklch` CSS, WaterLine PWA |
| Data | Cloudflare D1 (plain parameterized SQLite, forward-only migrations `0001`–`0019`) |
| Identity | Cloudflare Access (passkey + named service tokens) + in-Worker RS256 JWT verification |
| Edge security | WAF rate limiting, strict no-inline CSP, HSTS, DNSSEC, `workers.dev` disabled |
| IaC | OpenTofu (`infra/`): encrypted R2 remote state, Access, WAF, zone hardening, Email Routing |
| CI/CD | GitHub Actions: Biome lint, path-filtered cached `CI Gate` (`pnpm`, Playwright, OpenTofu), `gitleaks`, `zizmor`, a ruleset-conformance canary, staged `Release -> Infra -> Deploy -> Conformance` |
| Agent Routing | ICM + 3-level progressive disclosure: [`AGENTS.md`](AGENTS.md) -> domain `CONTEXT.md` -> [`docs/CONTEXT.md`](docs/CONTEXT.md) |

## Repository layout

```text
AGENTS.md          Level 1 routing catalog & 10 hard rules
apps/web/          React 19 PWA + WaterLine living sea (`apps/web/CONTEXT.md`)
apps/worker/       Hono 5 API + D1 migrations + Crons (`apps/worker/CONTEXT.md`)
infra/             OpenTofu Cloudflare infrastructure (`infra/CONTEXT.md`)
widget/            Scriptable iOS widget (`widget/CONTEXT.md`)
.agents/           ICM workflows & overhaul run logs (`.agents/CONTEXT.md`)
.github/           CI/CD, risk gates, Agent App PR/auto-merge (`.github/CONTEXT.md`)
docs/              Architecture, ADRs, design specs, runbooks (`docs/CONTEXT.md`)
```

## Develop

```sh
pnpm install --frozen-lockfile
pnpm dev          # unified React 19 + local Worker + D1 dev server (@cloudflare/vite-plugin)
pnpm lint         # Biome v2 check across TS, TSX, JSON, and CSS
pnpm typecheck && pnpm test && pnpm build
```

Live operational state: [`docs/status.md`](docs/status.md) · Design specification: [`docs/design/waterline-spec.md`](docs/design/waterline-spec.md) · Architecture: [`docs/architecture.md`](docs/architecture.md) · Costs: [`docs/costs.md`](docs/costs.md).
