# Agentic Software Factory (`.agents/`)

## Job
Structure agent workflows using Interpretable Context Methodology (ICM) and progressive disclosure: stable **Factory** templates (`skills/`, `workflows/`) separated from dated **Product** run records (`runs/`).

## Read Scope
- `AGENTS.md` (Level 1 global rules)
- `docs/runbooks/cloud-sessions.md` (REST `gh api` PR/CI commands in cloud sessions)
- `.agents/runs/2026-12-overhaul/PLAN.md` (active multi-wave architecture plan)

## Structure
- `hooks.json` & `hooks/` -> Cross-agent Antigravity lifecycle hooks (`handoff-threshold.py` shared with `.claude/hooks/handoff-threshold.sh`)
- `skills/` -> Cross-agent reusable skills (canonical in `.agents/skills/`, symlinked into `.claude/skills/` for Claude + Antigravity parity)
- `workflows/01_spec/` -> Scope, risk classification, ADR/design spec before edits
- `workflows/02_build/` -> Branching, tight scoped changes, local tests
- `workflows/03_verify/` -> Full verification gate and evidence hand-back; for a task in an active roadmap stage, publishing follows the loop (`docs/studio/OPERATING-MODEL.md`), otherwise it is a separate, owner-approved action
- `skills/next-task/` and `skills/verify/` -> The studio loop: pick a roadmap task and carry it to a ready PR; screenshot a visible change at 390, 1440 and 1920
- `runs/<YYYY-MM>-<slug>/` -> Persistent execution plans, checklists, and handoff notes for multi-PR initiatives

## Invariants
- `.agents/hooks.json` and `.agents/hooks/` are agent rails (`#! rails` in `.github/CODEOWNERS`): the edit hook asks first, and the owner reviews the PR (`ADR-041`).
- Never commit secrets, PII, or temporary scratch outputs into `.agents/runs/`.
