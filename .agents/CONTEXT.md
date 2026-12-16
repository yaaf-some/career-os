# Agentic Software Factory (`.agents/`)

## Job
Structure agent workflows using Interpretable Context Methodology (ICM) and progressive disclosure: stable **Factory** templates (`skills/`, `workflows/`) separated from dated **Product** run records (`runs/`).

## Read Scope
- `AGENTS.md` (Level 1 global rules)
- `docs/runbooks/cloud-sessions.md` (REST `gh api` PR/CI commands in cloud sessions)
- [Usage and context](../AGENTS.md#usage-and-context) controls when to continue, delegate or stop. Use the [handoff skill](skills/handoff/SKILL.md) before the reserve runs out. Context hooks cannot measure account allowance.
- GitHub #547 and #548 hold current priorities. Dated plans in `runs/` provide historical context.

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
