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

Evidence, from primary sources read 2026-12-08:

- Cloudflare lists **JavaScript, TypeScript, Python and Rust** as first-class Workers languages; other languages reach Workers only as Wasm modules ([Languages](https://developers.cloudflare.com/workers/languages/)).
- Rust runs through `workers-rs` and `wasm-bindgen`: a JavaScript shim loads the Wasm module, so it needs `wasm-opt` and size tuning, and Cloudflare warns that Wasm Workers are larger and start slower than JavaScript ones ([Rust](https://developers.cloudflare.com/workers/languages/rust/), [WebAssembly](https://developers.cloudflare.com/workers/runtime-apis/webassembly/)). Startup must finish within 1 second; the bundle limit is 64 MiB ([limits](https://developers.cloudflare.com/workers/platform/limits/)).
- **WASI support on Workers is documented as experimental**, with only some syscalls implemented. Workers also does not support threads ([WebAssembly](https://developers.cloudflare.com/workers/runtime-apis/webassembly/)). I found nothing in Cloudflare's docs saying the Wasm Component Model runs on Workers.
- WASI 0.3 was ratified on 2026-06-11 and its spec is stable. The Bytecode Alliance says runtime and toolchain support is "landing now" and that async guest bindings are "in-progress" for Python, JavaScript, C# and C ([WASI 0.3 launch](https://bytecodealliance.org/articles/WASI-0.3)). The ecosystem is real and moving, and it targets runtimes such as Wasmtime, not the Workers path used here.
- `sqlx`, `tokio` and raw IMAP/SMTP sockets do not apply on Workers, so most of the 74k lines of Rust would be rewritten under either option.
- The free tier allows 10 ms CPU per request, so small bundles and fast starts matter.

**Not established:** hiring demand for Wasm skills. Primary sources do not cover it, and I did not rely on secondary blogs for it.

**Decision:** TypeScript for the core. A small Rust→Wasm module (for example the scorer, loaded as a precompiled module) remains an optional demonstration, not a foundation. Revisit if Workers adds Component Model support.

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
