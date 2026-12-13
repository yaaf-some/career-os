# ADR-039: ICM Repository Structure, Progressive Disclosure, and Full-Stack Upgrade Sweep

- **Status:** accepted, 2026-12-11 (Wave 1 restructure; Waves 2–4 tooling & runtime upgrades).
- **Supersedes:** `web/AGENTS.md`, `docs/design/prototype/`, `docs/design/handoff.md`, `docs/design/rebuild-goal.md`.

## Context

Rapid multi-agent handoffs left the project with a 16.5 KB `AGENTS.md`, overlapping design histories, a dead HTML/JS prototype, a broken `.githooks/pre-commit` referencing deleted Rust/script paths, disconnected npm lockfiles in `web/` and `worker/`, no repository linter or formatter, 595 lines of hand-copied DTO interfaces in `web/src/api/api.ts`, dual dev servers, and custom `camera.ts` animation physics exhibiting 120Hz timing, velocity-spike, and iPhone letterboxing bugs.

## Decision

1. **ICM + Anthropic 3-Level Progressive Disclosure (Wave 1):**
   - Shrink `AGENTS.md` to a ~60-line routing catalog and 10 hard rules (`docs/status.md` holds live operational state).
   - Place scoped `CONTEXT.md` files (<= 40 lines each: Job, Read Scope, Invariants, Write Scope, Verification Gate) in every domain (`apps/web/`, `apps/web/src/app/world/`, `apps/worker/`, `apps/sts/`, `infra/`, `widget/`, `.github/`, `docs/`, `.agents/`) so memoryless agents pass the **Walk Test**.
   - Separate stable Factory patterns (`.agents/skills/`, `.agents/workflows/01_spec|02_build|03_verify/`) from dated Product artifacts (`.agents/runs/`).
   - Move `web/` and `worker/` under `apps/`, delete `docs/design/prototype/`, archive `ADR-001`–`016` (`docs/adr/archive/`) and pre-spec design logs (`docs/design/archive/`), consolidate UI truth into `docs/design/waterline-spec.md`, and repair `.githooks/pre-commit`.

2. **Monorepo Tooling & Dev/Build Unification (Wave 2):**
   - Adopt **`pnpm` workspaces + `catalog:`** for a single lockfile, shared dependencies, and `workspace:*` linking.
   - Adopt **`Biome v2`** (`biome.json`) for sub-second TypeScript, TSX, CSS, and JSON linting/formatting.
   - Adopt **`@cloudflare/vite-plugin`** (Vite 8 Environment API) to unify React 19 HMR with local `workerd` + D1 execution while keeping `createApp()` dependency-injected for sub-second Node unit tests.
   - Extract `.github/actions/*` composites and migrate complex JSON-heavy CI bash scripts to type-checked Node 22 TypeScript where beneficial.

3. **WaterLine Motion & End-to-End API Typing (Waves 3–4):**
   - Adopt **`motion` (`motion/react` `LazyMotion` + `MotionValue`)** exclusively inside the lazy `/` `world` chunk (0 KB added to first-load JS budget; ~15–18 KB of the 420 KB lazy budget) for 60/120Hz frame-rate-independent springs and gestures, paired with full-bleed phone viewport scaling and zero `<feGaussianBlur>` GPU rendering.
   - Export `AppType` from chained Hono routes + `@hono/zod-validator` in `apps/worker/` and replace manual DTO duplication in `apps/web/src/api/api.ts` with **`hc<AppType>`**.

4. **Database Layer Verdict — KEEP Plain Parameterized SQL:**
   - Reject migrating 19 forward-only SQL migrations (`0001`–`0019`, containing custom SQLite triggers, views, and `db.batch()`) to Drizzle ORM. On Workers Free (**10 ms CPU cap**), avoiding ORM query/schema instantiation protects cold-start headroom while keeping database portability (Rule 8). Add lightweight typed SQL row helpers and `@cloudflare/vitest-pool-workers` smoke coverage instead.

## Consequences

- (+) Agents read ~60 lines at boot + ~35 lines per domain instead of loading 16.5 KB+ of mixed history, eliminating context rot.
- (+) Unified linting, single dependency install, zero-codegen end-to-end API type safety, and native Framer-grade springs for WaterLine without breaking the 160 KB first-load budget or 10 ms Worker CPU limit.
- (−) Wave 1–2 rename and lockfile migration touch `risk:high` paths and require one-time `pnpm` adoption in CI and cloud setup scripts.
