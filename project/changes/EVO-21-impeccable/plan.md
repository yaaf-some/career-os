# EVO-21 plan: impeccable install, context files, critique

One PR on a branch from `main` (`feat/EVO-21-impeccable`). No Rust or scanner change and no web code change. Commit as the `yaaf-some` noreply identity.

## Steps

1. [x] **Install** (`.claude/skills/impeccable/`, the Antigravity skills folder, `.claude/settings.json`)
   - Run `npx -y impeccable@4.12.0 install --scope=project --providers=claude,antigravity`, accepting the hook.
   - Find where the Antigravity copy landed. If it is not the folder the repo uses for skills (`.agents/skills/`), move it there.
   - Delete any `.claude/agents/impeccable*` files it adds.
   - Verify: `.claude/skills/impeccable/scripts/impeccable context` runs from the repo root; `cat .claude/skills/impeccable/scripts/VERSION` prints 4.12.0; `.claude/settings.json` holds only the three impeccable hooks.
2. [x] **Gitignore** (`.gitignore`)
   - Add impeccable's `impeccable-ignore-start/end` block from its README.
   - Verify: `git check-ignore` matches a sample screenshot path and a sample critique report path under `.impeccable/`.
3. [x] **PRODUCT.md** (repo root)
   - Run `/impeccable init`. Answer from `docs/charter.md` and this spec, with no personal data. Mode: Operate.
   - Verify: a PII grep (`@`, phone patterns, `ts.net`, the owner's names, private repo names) is clean.
4. [x] **DESIGN.md** (repo root, `.impeccable/design.json` if generated)
   - Run `/impeccable document`. Then edit it down: remove copied hex or token values, link to `web/src/index.css`, and state that the AGENTS.md "UI Design Contract" is binding.
   - Verify: `grep -E '#[0-9a-fA-F]{3,8}\b' DESIGN.md` is empty; `impeccable context` loads both files without `CONTEXT_STALE`.
5. [x] **Detector baseline** (`.impeccable/config.json`)
   - Run `npx impeccable@4.12.0 detect --json web/src` and sort the findings: real (left for EVO-13/14/15), or conflicting with the contract (waived with a reason, for example a rule that bans the serif title the contract requires).
   - Verify: `detect --report-unused-ignores web/src` reports no stale waivers.
6. [x] **Throwaway instance**
   - `cd web && npm run build`, then `e2e/run-local.sh 18100` and `e2e/seed.sh 18100` (needs an unsandboxed run).
   - Verify: `curl -s http://127.0.0.1:18100/healthz` returns ok. Never port 8080.
6a. [x] **Inventory** (`project/changes/EVO-21-impeccable/inventory.md`)
   - Walk the router, features, components and dialogs. List each surface's purpose, how often it's used and its states.
7. [x] **Critique, inline, read-only** (`project/changes/EVO-21-impeccable/critique.md`)
   - For each surface in the inventory: `impeccable shot` in light and dark at desktop and 390px widths, `npx impeccable@4.12.0 detect http://127.0.0.1:18100/<route>`, then `/impeccable critique <screen>` run in this context.
   - Also run `/impeccable audit` for accessibility, responsiveness and theming.
   - Write scores and issues ranked P0–P3, each tagged *refine* or *world*, plus cross-cutting scores.
7a. [x] **Redesign directions** (comps in the scratchpad only)
   - Use impeccable's new-work flow to draft 2–3 candidate worlds. Build each as a static HTML comp of Triage or Today with synthetic data.
7b. [x] **Decision guide** (`project/changes/EVO-21-impeccable/decision.md`, plus a private page)
   - Weighted criteria, options A, B and C, costs, a scored comparison, open questions and a recommendation.
   - Verify: `git status` shows no screenshots or comps; the critique, the guide and the page mention only synthetic data.
8. [x] **Docs** (`AGENTS.md`, `project/evolution.md`, `project/STATE.md`)
   - Add the AGENTS.md line, the EVO-21 entry and id, and the state note.
9. [x] **Checks and PR**
   - `cd web && npm run typecheck && npm test && npm run build`, and a PII scan of every new file, untracked ones included.
   - Open the PR with the library-check table and the `### Modern Web Guidance` section (`npx -y modern-web-guidance@latest search "design system documentation"`).
   - Stop for the owner's refine or redesign decision. That decision becomes the scope of EVO-13 onward, or of a separate redesign change.
