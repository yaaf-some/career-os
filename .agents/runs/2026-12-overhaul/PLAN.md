# Career OS — 2026-12 Architecture, CI/CD, Secrets & WaterLine Overhaul

**Status:** Owner-approved on 2026-12-11 · **Target Cost:** $0/mo (Cloudflare Free Tier + GitHub Actions Public Repo)

## Owner-Approved Architectural Decisions
1. **Workspace Layout:** Clean ICM monorepo directories (`apps/web/`, `apps/worker/`, optional `packages/contracts/`).
2. **WaterLine Animation Engine:** `motion` (`motion/react` `LazyMotion` + `MotionValue` + `useTransform`) inside the lazy `/` `world` chunk (0 KB added to first-load JS budget).
3. **Execution Order:** **Wave 1 -> Wave 2 -> Wave 3 -> Wave 4 -> Wave 5**.

## Live Wave Status

| Wave | Scope | Status | Notes |
|---|---|---|---|
| **Wave 1** | ICM repo structure (`apps/`, `.agents/`, `CONTEXT.md`), fat-trimming, `AGENTS.md` compaction, `ADR-037`–`039` | `merged` | PR #371 |
| **Wave 2** | `pnpm` workspaces + `catalog:`, `Biome v2`, `@cloudflare/vite-plugin`, path-filtered & cached CI + composite actions | `merged` | PR #372; the Cloudflare tooling then moved to the `cf` CLI and plugin v2 (PR #385, `ADR-042`) |
| **Wave 3** | WaterLine full-bleed iPhone viewport, `motion/react` 60/120Hz physics, 0-blur GPU rendering, continuous living-world horizon, real-motion WebKit E2E | `merged` | PR #373 |
| **Wave 4** | Hono RPC (`hc<AppType>`) + `@hono/zod-validator` (Worker PR Previews dropped, `ADR-038`) | `merged` | PRs #392, #393, #423, #424: every web call goes through `rpc.ts`; Previews not planned (2026-12-14) |
| **Wave 5** | `apps/sts` Ephemeral OIDC STS Worker + Cloudflare Secrets Store runtime migration + `HCSEC-2026-64` PR plan hardening + deleting static GitHub secrets | `dropped` (2026-12-15) | Replaced by `ADR-046`: no secrets for branches, plan on `main` only, daily credentials check in the app |

---

## Architecture Summary Across All 5 Waves

### 1. ICM + Anthropic Progressive-Disclosure Repository Layout
Synthesizes `RinDig/icm-architect` (Walk-Test `CONTEXT.md`, Factory vs Product separation), `ichigoSan` (numbered stage workflows replacing agent orchestration bloat), Rui Nunes (explicit date-stamped organization avoiding context rot), and Anthropic's *Effective Context Engineering for AI Agents* (3-level filesystem progressive disclosure):
- **Level 1 (`AGENTS.md`):** ~60-line routing catalog and 10 non-negotiable rules.
- **Level 2 (`*/CONTEXT.md`):** Domain contracts (`Job`, `Read Scope`, `Invariants`, `Write Scope`, `Verification Gate`) in `apps/web/`, `apps/web/src/app/world/`, `apps/worker/`, `infra/`, `widget/`, `.github/`, `docs/`, `.agents/`.
- **Level 3 (`docs/`, `.agents/runs/`):** Deep specs, runbooks, active ADRs (`017`–`039`), and archived history (`docs/adr/archive/`).

### 2. Full-Stack Keep / Upgrade Decisions (`ADR-039`)
- **Keep:** React 19.3, Vite 8.4 (Rolldown), TanStack Router/Query, plain `oklch` CSS tokens, Hono 5, Zod 4.6, `jose` 6.3, `postal-mime` 4.2, plain parameterized D1 SQL + `db.batch()` (Drizzle ORM rejected to protect the 10 ms Free-tier CPU cap).
- **Upgrade:** `pnpm` workspaces + `catalog:` (single lockfile), `Biome v2` (TS/TSX/CSS/JSON linting/formatting), `@cloudflare/vite-plugin` (unified Vite 8 + `workerd` dev/build), Hono RPC `hc<AppType>` + `@hono/zod-validator` (eliminating duplicated `api.ts` types), `motion/react` `LazyMotion` inside lazy `/`, and DRY GitHub composite actions.

### 3. Secretless Cloudflare Architecture (`ADR-037`, superseded by `ADR-046` on 2026-12-15; kept as the record of the dropped plan)
Closes the December 5, 2026 `HCSEC-2026-64` CI secret-scraping blast radius within $0 Free Tier:
- **Worker Runtime Secrets -> Cloudflare Secrets Store (Write-Only):** Move `ALLOWED_EMAIL`, `ACCESS_*`, `ADZUNA_*`, `USAJOBS_*`, `CF_ANALYTICS_TOKEN` out of GitHub Secrets into `secrets_store_secrets` bindings.
- **CI/CD Auth -> `apps/sts` Ephemeral OIDC STS Worker:** Verifies GitHub Actions OIDC JWTs (`id-token: write`) via `jose` against strict `repo`/`ref`/`environment`/`job_workflow_ref` claims; mints 10–15 min Account API tokens (`expires_on`) and R2 temp credentials (`object-read-only` for PR `tofu plan -lock=false`, `object-read-write` on `main` apply only), and revokes them immediately on job completion.
- **Zero Static CF/R2/Runtime Tokens in GitHub:** Static CF tokens `3 -> 0`, R2 keys `2 -> 0`, Worker runtime secrets `10+ -> 0`. `career-os-operator` rotates to a 60-day TTL via Claude Network Secrets proxy.

### 4. Hybrid CI/CD Software Factory (`ADR-038`)
- **GitHub Actions:** Path-filtered `changes` job under single required `CI Gate`, cached Playwright WebKit/Chromium + OpenTofu + `pnpm` store, shared `apps/web/dist` artifact, and full `Release -> Infra -> Deploy (Time Travel bookmark, D1 migrate, ADR-035 release alias check, triggers deploy, auto-rollback) -> Conformance` orchestration.
- **Cloudflare Workers Previews (dropped 2026-12-14, `ADR-038`):** the plan was isolated `[previews]` bindings behind a wildcard owner-only Access app. The owner reviews UI on the phone after merge. Tooling is not the blocker (`cf previews deploy` exists); building it needs a `previews` config, a preview D1 or demo data, an Access app and a credentialed CI or Workers Builds step (`ADR-038` correction).

### 5. WaterLine UX & GPU Performance Fixes (`docs/design/waterline-spec.md`)
- **Full-Bleed iPhone Width:** Replace letterboxed `Math.min(w/W, h/H)` stage scaling with `computeViewport` full-screen edge-to-edge scaling, expanded aspect-preserving `svgBox` bleed, crisp 1:1 HTML columns, safe-area padding, and synced `<meta name="theme-color">`.
- **60/120fps Interruptible Motion:** Replace overdamped `stiffness: 36` spring, hardcoded `dt = 1/60/4` 120Hz bug, dead-tail easing, and `d.last = 0` drag velocity spike with `motion/react` `LazyMotion` (`domAnimation`) + elapsed-time critically damped springs (~500–650 ms).
- **Zero-Blur Rendering & Living-World Continuity:** Rename `world.ts` to `scene.ts` (resolving macOS APFS case collision); replace animated `<feGaussianBlur>` fog ellipses + `blur2` reflections + `.w-diver-glow` blur with soft gradients; cull/pause non-adjacent panels via `visiblePlaces`; replace the 90%-opaque `.w-fog` wall with translucent mist (`<= 0.24`) over a continuous sea backdrop; add full-width, 393×852 PWA, and real-motion WebKit E2E coverage.
