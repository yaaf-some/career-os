# ADR-038: Hybrid CI/CD — Path-Filtered Cached GitHub Actions + Cloudflare Workers Previews

- **Status:** accepted, 2026-12-11 (Wave 1 specification; CI caching in Wave 2). **Amended 2026-12-14: decision 2 (Worker Previews) is withdrawn**, see the note under Decision.
- **Builds on:** `ADR-030`–`ADR-036`, `docs/costs.md`.

## Context

The repository already runs Cloudflare Workers, D1, Access, R2, and Email Routing on Cloudflare's Free Tier, leading to two natural questions:
1. Should CI/CD move completely from GitHub Actions to **Cloudflare Workers Builds** (or **Cloudflare Containers / Sandbox SDK**)?
2. How can we eliminate current CI bottlenecks (duplicate `web` builds across `ci.yml` and `deploy.yml`, uncached ~400 MB Playwright WebKit downloads on every PR, uncached OpenTofu binaries, and running all suites on docs-only PRs)?

Evaluated on verified 2026 Cloudflare Free Tier specifications:
- **Cloudflare Workers Builds (Free):** 3,000 build min/mo, 10 GB automatic dependency/build caching, **100 Worker Previews** per Worker, **but only 1 concurrent build** and no support for Playwright WebKit, OpenTofu, `gitleaks`, `zizmor`, `shellcheck`, or `Risk Gate`.
- **Cloudflare Containers / Sandbox SDK:** Requires **Workers Paid ($5/mo minimum)** — incompatible with the $0 Free Tier target (`docs/costs.md`).
- **GitHub Actions (Public Repo):** Unlimited standard runner minutes, 20 concurrent jobs, and full support for our `Release -> Infra -> Deploy (D1 Time Travel bookmark, D1 migrate, ADR-035 release alias check, triggers deploy, auto-rollback) -> Conformance` choreography.

## Decision

Adopt a **Hybrid Software Factory** that captures the best of both platforms at **$0/mo**:

1. **Keep Verification Gates, OpenTofu & Production Release Orchestration on GitHub Actions:**
   - Add a fast `changes` path-filter job in `.github/workflows/ci.yml` while keeping `CI Gate` as the single required check on `main` (docs-only PRs skip Playwright/OpenTofu cleanly).
   - Build `apps/web/dist` once in `web` and share the artifact with `worker`.
   - Cache the `pnpm` store, Playwright WebKit/Chromium binaries (keyed by lockfile version), and OpenTofu binary + provider cache.
   - Extract DRY composite actions under `.github/actions/` (`setup-workspace`, `setup-tofu`, `cf-oidc`).

2. **Withdrawn (2026-12-14, owner decision): Cloudflare Workers Previews for instant PR UI review.** The owner dropped it for now and reviews UI on the phone after merge, so none of it is built. **Correction, same day:** the first version of this note said `cf` has no preview command, which was wrong. `cf previews deploy` and `cf previews delete` exist (Cloudflare's own Wrangler replacement, `ADR-042`), so tooling is not the blocker. What is still needed to build it: a `previews` block in `apps/web/cloudflare.config.ts` (the schema is not yet checked), a preview D1 (or demo data only), an owner-only Access app in `infra/access.tf` (owner approval), and a Workers Builds or CI step to run `cf previews deploy` (CI would need Cloudflare credentials, which waits on Wave 5's OIDC token service, or Workers Builds, a one-time dashboard step by the owner). The original text is kept for the record:
   - **Re-spec needed (2026-12-13):** `wrangler.jsonc` is gone (`ADR-042`). Bindings now live in `apps/web/cloudflare.config.ts`, so the `[previews]` wording below must be restated against that file before any Previews work starts. The Access app and the preview D1 still need owner approval.
   - Enable isolated `[previews]` bindings in `apps/worker/wrangler.jsonc` bound to a non-production `career-os-preview` D1 database (or demo mode), ensuring PR previews **never** read or write production D1.
   - Protect `*-career-os.<subdomain>.workers.dev` behind an owner-only wildcard Cloudflare Access application in `infra/access.tf`.
   - Connect Cloudflare Workers Builds strictly for branch/PR preview URLs (`pr-N-career-os.<subdomain>.workers.dev`), giving instant iPhone Safari testing before PR approval.

## Consequences

- (+) Docs-only PRs clear `CI Gate` in seconds; UI and API PRs avoid redundant builds and browser re-downloads.
- (withdrawn, 2026-12-14) Owner can test WaterLine touch feel on a real iPhone via an Access-protected Cloudflare Preview URL for every UI PR before merging.
- (+) Preserves every safety guarantee of `release.yml`, `deploy.yml`, and `infra.yml`.
- (+) Only one integration surface remains (GitHub Actions) now that Previews are withdrawn.
