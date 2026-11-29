---
name: career-os-evolution
description: "Run one EVO ticket of the career-os evolution overhaul (edge/auth, backups, Rust scanner, native AI router + fit rubric, 3-mode UX, web security). Reads project/evolution.md first; the docs/specs/ blueprints are background only."
user-invocable: true
argument-hint: "[EVO ticket id, e.g. EVO-7]"
---

# career-os evolution runner

## Read order

1. `project/STATE.md`, then **`project/evolution.md`**: the owner's decisions and the ticket list. Where it disagrees with a blueprint, `project/evolution.md` wins (e.g. native Rust AI router, not LiteLLM; Litestream to Garage, not R2; no break-glass path).
2. Only the blueprint for the ticket's track, as background:
   - Edge, auth, backups, scanner: `docs/specs/01-architecture-edge.md`
   - AI router, fit rubric: `docs/specs/02-hybrid-ai-litellm.md`
   - UX modes, design contract: `docs/specs/03-ux-frontend-redesign.md` (visuals in `docs/specs/mockups/`)
   - Google write guard: `docs/specs/05-google-docs-write-guard.md`
   - `docs/specs/04-devops-master-reference.md` is portfolio context only (`stator` is out of scope).
3. The relevant `docs/` files (`architecture.md`, `trust.md`, ADRs).

## Protocol

1. Inspect the existing code first: much of the blueprints already exists (see "Decisions" in `project/evolution.md`).
2. Propose with `project-propose`: `project/changes/<EVO-id>-<slug>/spec.md` + `plan.md`, honouring the blueprint's Non-Goals and the decisions. Stop for owner approval.
3. Implement only that ticket (`project-execute`), on its own branch and PR.
4. Web work: run the `modern-web-guidance` skill first (`search`, `retrieve` the guides listed for the ticket in `project/evolution.md`) and end the PR with a `### Modern Web Guidance` section. Browser policy: Baseline Newly Available is allowed when feature-detected and degrading gracefully; no polyfills; must work on current iOS Safari.
5. Run the full checks for every surface touched (AGENTS.md rule 3), plus any verification the blueprint lists that applies (`docker compose config -q`, Trivy for image changes, `cd e2e && npm test`). Report exact output.
6. Public repo: placeholders only (`career.example.com`, `your-mac-mini.your-tailnet.ts.net`); PII-scan tracked and untracked files before committing.
