# Career OS Platform Stack Map

## Core Layers and Primary Paths

| Layer | Stack & Key Patterns | Primary Paths |
| :--- | :--- | :--- |
| **Cloudflare Worker API & Crons** | Hono 5 chained `AppType` RPC, D1 (`db.batch()`, forward-only `migrations/`), Workers AI, bounded Crons, `verifyAccess` JWT fail-closed, `validate()` / `parseBody` | `apps/worker/src/routes/`, `apps/worker/src/{discovery,extract,guard,intake,mail,scoring,tailor,usage}/`, `apps/worker/migrations/` |
| **Fullstack Web PWA** | React 19, Vite 8, TanStack Router/Query, `hc<AppType>` (`src/api/rpc.ts`), `clientFetch` (`X-CareerOS-Client: web`), iOS Safari WebKit target, `cf build` + `cf deploy --prebuilt --dry-run` | `apps/web/src/api/`, `apps/web/src/app/`, `apps/web/cloudflare.config.ts`, `apps/web/scripts/budget.mjs` |
| **GitHub Actions & Security** | `CI Gate`, Agent App PR + ruleset auto-merge (`ADR-041`), SHA-pinned actions, `set -euo pipefail`, `zizmor`, `gitleaks`, `main`-only `production` & `agent-pr` secret envs (`ADR-046`) | `.github/workflows/`, `.github/actions/`, `.github/scripts/`, `.github/CODEOWNERS` |
| **Agentic Factory** | Cross-agent skills in `.agents/skills/` (symlinked to `.claude/skills/`), phased workflows (`01_spec`, `02_build`, `03_verify`), lifecycle hooks (`hooks.json`), dated run plans | `.agents/skills/`, `.agents/workflows/`, `.agents/hooks/`, `.agents/runs/`, `AGENTS.md` |

## Owner-Gated Paths (CODEOWNERS Review Required)

- Worker security & config: `apps/worker/src/{access,env,security,csrf,app}.ts`, `apps/worker/src/guard/*`, `apps/worker/migrations/*`, `apps/web/cloudflare.config.ts`
- CI & agent rails: `.github/*`, `.agents/hooks.json`, `.agents/hooks/*`
- Package & context governance: `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `biome.json`, `**/CONTEXT.md`

## Standard Verification Gates

- Worker + Web: `pnpm lint && pnpm --filter @career-os/worker typecheck && pnpm --filter @career-os/worker test && pnpm --filter @career-os/web build && pnpm --filter @career-os/web build:check`
- GitHub scripts: `set -euo pipefail; for t in .github/scripts/*.test.sh; do bash "$t"; done && shellcheck .github/scripts/*.sh`
- E2E (when UI/RPC touched): `pnpm --filter @career-os/web e2e`
