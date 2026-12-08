# ADR-017: Move to Cloudflare Workers (TypeScript, D1, Access)

- **Status:** accepted, 2026-12-08
- **Supersedes:** ADR-001 (architecture), ADR-002, ADR-006, ADR-007, ADR-010, ADR-011, ADR-012 (self-hosted runtime, in-process scanner, local-only AI, CalDAV, IMAP). ADR-003, ADR-005 and ADR-009 are void with the features they described. ADR-008, 013, 014, 015, 016 stand in intent and are re-expressed in later phases.

## Context

The system ran as a Rust API, Node scanner and sidecars in Docker Compose on a home Mac mini, reached over Tailscale. It worked, but the operating model (host, backups, restore drills, local deploy scripts) was most of the work, none of it transferable, and the project exists to demonstrate cloud-native architecture and DevOps practice on a free tier.

## Decision

1. **Runtime:** Cloudflare Workers with **Hono on TypeScript**.
2. **Data:** **D1** (SQLite). A clean baseline migration replaces the 20 Rust-era migrations.
3. **Identity:** **Cloudflare Access** (self-hosted app, one allow policy, one email) plus **in-Worker verification** of the Access JWT (signature, issuer, audience, expiry, email). Missing configuration returns 503.
4. **Edge:** custom domain only (`workers.dev` and preview URLs off), WAF rate limit, strict security headers.
5. **IaC and delivery:** OpenTofu for Access and WAF; Wrangler for the Worker; GitHub Actions with one required gate, deploy on merge to `main`.
6. **Scope:** lean core. Dropped: IMAP, CalDAV, SMTP digest, local-model bridge, Tailscale, Litestream/Garage backups. Email Routing may return as an optional later phase.

## Why TypeScript and not Rust/WASM

Workers' first-class runtime is V8 isolates; Rust runs as a WASM module behind a JavaScript shim (`workers-rs`). `sqlx`, `tokio` and raw IMAP/SMTP sockets do not apply, so most of the 74k lines would be rewritten either way. Binary size affects start-up and the free tier has a 10 ms CPU budget. TypeScript has the smallest bundles, the fastest path to done, and the strongest ecosystem fit. A small Rust→WASM module (for example the scorer) remains an optional demonstration, not a foundation.

## Consequences

- (+) No hosts to run; backups, TLS, DDoS and rollbacks are platform features.
- (+) Auth is defense in depth and tested; infra is reviewable code.
- (−) Free-tier limits shape the design: scans are chunked and scheduled; D1 free-plan row limits are enforced since 2026-09-01.
- (−) Some Cloudflare coupling. Contained to bindings (D1, AI, assets) behind thin interfaces; SQL and HTTP layers are portable.
- (−) The web app has no data endpoints until the API is ported in phase 2.

## Phases

1. Platform, identity, delivery (this change).
2. Core API: sources, jobs, applications, notes, tags, views.
3. Discovery on Cron, Workers AI scoring and tailoring, alerts, optional Email Routing, observability dashboards.
