# Agentic Software Factory (`.agents/`)

## Job
Structure agent workflows using Interpretable Context Methodology (ICM) and progressive disclosure: stable **Factory** templates (`skills/`, `workflows/`) separated from dated **Product** run records (`runs/`).

## Read Scope
- `AGENTS.md` (Level 1 global rules)
- `docs/runbooks/cloud-sessions.md` (REST `gh api` PR/CI commands in cloud sessions)
- [Usage and context](../AGENTS.md#usage-and-context) controls when to continue, delegate or stop. Use the [handoff skill](skills/handoff/SKILL.md) before the reserve runs out. Context hooks cannot measure account allowance.
- GitHub #547 and #548 hold current priorities. Dated plans in `runs/` provide historical context.

## Choose the workflow

- **Triage or review.** Check the current PR head, changed paths, failed job and relevant issue. Return the failing assertion and a reproduction. Read bounded excerpts before requesting full logs. Use a lightweight model such as Luna for mechanical comparisons.
- **Implementation.** Use one owner for an edit and its tests. Sol is a reasonable starting point when selectable. Use Astra for unresolved cross-system failures or competing design constraints. Keep the session when the next change needs the same evidence.
- **Independent work.** Delegate only when a separate result would change the next decision and can be produced while the lead works. Give the agent the base SHA, goal, allowed files, acceptance test and a stop condition. Ask for a short result with paths and uncertainties. Use a fresh context for self-contained tasks. Respect the current host's permissions and model availability.
- **Concurrent PRs.** Give each writer a separate worktree. Check which branch owns each file before editing. Assign shared files to one writer. The lead runs the final gates once on the combined change. Browser suites across worktrees use the same preview ports, so schedule one at a time.
- **WaterLine.** Pick one observable action from the issue and the relevant hybrid panel. Record the baseline at a fixed viewport, renderer, time and route. Change one variable and replay the action in the browser. Compare matched frames and one measurable outcome, such as mesh intersections. Use visual review (Terra when available) for silhouette and legibility. Keep a regression case for failures the presets miss. Record physical-device gaps separately.

At a phase boundary save the smallest reproducible record in the [handoff](skills/handoff/SKILL.md). Include the checked revision, any local diff, command, outcome, artifact path and next unverified step. Reuse evidence only when inputs and environment still match. A new session should check drift before restarting a test or opening another PR.

For the next three comparable tasks, note duplicate suite starts, elapsed verification time and regressions caught in the local handoff. Keep an extra agent or step only when the evidence justifies its cost. Keep account readings private.

References include [Codex best practices](https://learn.chatgpt.com/guides/best-practices), [subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents), [model selection](https://learn.chatgpt.com/docs/model-selection) and [game development](https://learn.chatgpt.com/use-cases/collections/game-development).

## Structure
- `hooks.json` & `hooks/` -> Cross-agent Antigravity lifecycle hooks (`handoff-threshold.py` shared with `.claude/hooks/handoff-threshold.sh`)
- `skills/` -> Cross-agent reusable skills (canonical in `.agents/skills/`, symlinked into `.claude/skills/` for Claude + Antigravity parity)
- `workflows/01_spec/` -> Scope, risk classification, ADR/design spec before edits
- `workflows/02_build/` -> Branching, tight scoped changes, local tests
- `workflows/03_verify/` -> Full verification gate, scratchpad commit/PR files, Agent App PR dispatch, CI check polling
- `runs/<YYYY-MM>-<slug>/` -> Persistent execution plans, checklists, and handoff notes for multi-PR initiatives

## Invariants
- `.agents/hooks.json` and `.agents/hooks/` are agent rails (`#! rails` in `.github/CODEOWNERS`): the edit hook asks first, and the owner reviews the PR (`ADR-041`).
- Never commit secrets, PII, or temporary scratch outputs into `.agents/runs/`.
