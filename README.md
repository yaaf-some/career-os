# Waterline

Waterline is a single-user job-search operating system delivered as a cozy-horror fishing game. It is also a reference implementation for cloud-native architecture, zero-trust access and an evidence-driven agentic SDLC. Designed to stay within Cloudflare's free tier.

The app discovers and evaluates real opportunities, prepares grounded application documents and tracks progress. Waterline turns that workflow into a living coastal world: the boat is a refuge, discovery is optional, and the player decides every consequential career action.

```text
Browser → Cloudflare WAF → Access → Worker (Hono / TypeScript)
                                      ├─ Waterline React PWA
                                      ├─ D1 (SQLite)
                                      └─ Discovery, scoring and Workers AI
```

The repository, package names and deployed technical identifiers still use `career-os`; the product is Waterline.

The Worker independently verifies Access for every request, including static assets; writes have the additional client-header guard. Public source never contains private job data or credentials.

| Area | Current implementation |
|---|---|
| Web | React 19, Vite 8, TanStack Router/Query, Three.js WebGPU/TSL with WebGL2 fallback |
| API | Hono 5, TypeScript, standard Web APIs; parameterized SQL and forward-only D1 migrations |
| Delivery | GitHub Actions CI Gate, scoped CODEOWNERS, reviewed release provenance and isolated deploy; docs-only merges do not deploy |
| Development | Cloud-first deterministic checks; Mac GPU and physical iPhone testing at appropriate milestones |
| Assets | Linked Blender source experiments and verified optimized GLBs in `packages/assets/` |

## Start here

- [Current status](docs/status.md) and [handoff](docs/studio/HANDOFF.md): what is shipped, what remains unaccepted, and current priorities.
- [Product specification](docs/design/waterline-spec.md), [roadmap](docs/design/waterline-roadmap.md) and [art guide](docs/design/art-style.md): design and acceptance.
- [Architecture](docs/architecture.md), [trust](docs/trust.md), [costs](docs/costs.md), and [runbooks](docs/runbooks/README.md).
- [AGENTS.md](AGENTS.md): the repository's rules and domain documentation routing. [Documentation index](docs/CONTEXT.md).

## Repository layout

```text
apps/web/          Waterline React PWA
apps/worker/       Worker API, D1 migrations and crons
packages/assets/   Authored 3D assets and build tools
widget/            Scriptable iOS widget
experiments/       Isolated research and verification, not shipping dependencies
docs/              Specifications, architecture, ADRs, runbooks and studio roadmap
.agents/ .github/  Agent guidance and release/check gates
```

## Develop

Use Node >=22 and the pinned pnpm version in `package.json`. In an isolated checkout:

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm lint
pnpm typecheck && pnpm test && pnpm build
bash scripts/check.sh             # full repository checks; --full adds build and e2e
```

The dev server includes the local Worker and D1. Use fictional fixtures; no production credentials or data are needed for verification. See the [cloud workflow](docs/runbooks/cloud-sessions.md) and [native visual checks](docs/runbooks/shots.md).
