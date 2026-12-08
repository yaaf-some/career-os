# career-os: plan for the rest of the project

Status as of 2026-12-08, after PR #199. This file is the phase plan. `project/queue.json` says what is done and passing, `project/ROADMAP.md` says what is next, and `project/STATE.md` says what is blocking. If this file disagrees with the queue, the queue wins.

## Where we are

- **Queue:** 10 tasks done and archived (`fit-*` x6, `rust-scanner-cutover`, `tailnet-edge`, `google-teardown`, `runbook-system`). Ready: `ai-discovery`, `ai-bench-routing`.
- **Kanban board `career-os`:** holds 34 archived legacy-era worktree cards from an old auto-decomposed plan, plus two orphaned blocked cards (`t_71826d7f` duplicates `fit-shadow-run`; `t_4f5a17e5` is an owner decision on real jobs). It does not match the queue, so it is not the plan.
- **Open PRs:** Dependabot group PRs #163 to #167 only.
- **Legacy id refs:** about 138 live files still use legacy ids outside archive, ADRs and migrations.
- **Blockers:** the local model path (the app is written for Ollama; the box runs llama.cpp on :8098), the golden-set location, the unverified Caddy hop, and owner decisions on discovery sources and the ATS index default.

## Rules

1. **One source of truth per thing.** `queue.json` = done and passing. `ROADMAP.md` = what is next. `STATE.md` = blockers. `PLAN.md` = phases. The Kanban board mirrors the queue and never holds its own plan.
2. **Slugs only.** No new legacy or JOB ids. Legacy ids are mapped in `project/archive/` (legacy id map).
3. **One task = one PR = one slug.** Each task folder holds `TASK.md`, `CONTEXT.md` and `check.md` (exact command output). Merge only after CI Gate is green.
4. **Deterministic first.** Scoring, gating, dedupe and routing are code. An LLM is used only where judgment is needed (extraction, classification).
5. **Owner gates are explicit.** Deploys, `FIT_MODE`, `.env` and secrets, enabling any discovery source, and anything that edits `AGENTS.md` are owner decisions. They become `needs-owner` cards and never go to a worker.

## Phases

### Phase 0: Reset (docs and board only)

| # | Slug | What | Done when |
|---|---|---|---|
| 0.1 | `legacy-id-cleanup` | Rewrite live legacy id refs to slugs or plain descriptions. Leave ADRs and migrations alone. | grep of the live tree (excluding archive, adr, migrations) returns 0; tests and clippy green |
| 0.2 | `board-rebuild` | Close the two orphan blocked cards with a note; create one card per live queue slug. | Board counts match `queue.json` ready plus blocked |
| 0.3 | `dependabot-triage` | Review #163 to #167. Merge green patch-level bumps; flag majors for the owner. | Each PR merged or closed with a reason on its card |
| 0.4 | `docs-reconcile` | Update `docs/system/*` and `docs/INDEX.md` to the new layout. `AGENTS.md` only with owner approval. | No dead `project/tickets/` or legacy-id task paths in docs |

### Phase 1: Owner decisions that unblock the ready work

| # | Slug | What | Owner decision |
|---|---|---|---|
| 1.1 | `model-path` | Pick one: (a) add a llama.cpp OpenAI-compatible provider in `crates/api/src/ai/`, or (b) install Ollama and point `AI_LOCAL_URL` at it. Decision card first, then implementation. | Yes |
| 1.2 | `golden-set-locate` | Owner points at the frozen golden set. It is not in the repo, by design. | Yes |
| 1.3 | `caddy-e2e` | Verify the tailnet path through `~/.hermes/caddy/Caddyfile` with the real identity header. Record in `check.md`. | Needs one request from the owner's device |

### Phase 2: ai-discovery

| Slice | What | Gate |
|---|---|---|
| A | Re-baseline: correct the stale ai-discovery note and rewrite `project/tasks/ai-discovery/TASK.md` to match the code. The posting guard exists; PR 6 is the real gap. Docs only. | None |
| B | Nightly run stores API and HN hits through the existing guard, with dedupe, 409 on a double decision, and a counts-only run row. Tests for untrusted-text isolation. | Owner picks default-on sources (Arbeitnow, HN, Himalayas, Adzuna); ATS index default recommended off |
| C | Owner-approved live night, counts only, output in `evidence/`. | Owner approves the deploy |
| D | LLM classify and plan (`AiTask::DiscoveryClassify`, `DiscoveryPlan`). | Blocked on 1.1 and 1.2 |

### Phase 3: ai-bench-routing

Blocked on 1.1 and 1.2. Once unblocked: run the bench on the frozen set, record measured winners in `docs/system/ai-and-fit.md`, and close.

### Phase 4: Close-out

- Owner-approved deploy of current `main` if anything has changed since `4420b73`.
- Stator: confirm the Kanban status of `t_9a706dff` against the real PR state.
- Close the owner-gate card `t_4f5a17e5` once the owner has run real jobs through the fit check and compared verdicts.

## Cut

Application Studio, candidate interview, company scout, mobile polish, and the hybrid AI backend are cut (see `ROADMAP.md`). The 34 legacy-era archived cards stay archived.
