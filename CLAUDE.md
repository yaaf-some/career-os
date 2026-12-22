@AGENTS.md

`AGENTS.md` is the single set of rules for Claude Code, Codex and Antigravity, so nothing project-specific goes here. Claude-only settings (deny rules, hooks, model) live in `.claude/settings.json`.

WaterLine art and 3D assets (anything under `apps/web/src/app/world/` or `packages/assets/`): load the `waterline-studio` skill first (`.claude/skills/waterline-studio/SKILL.md`).

Claude Code Project threads and their coordinator (claude.ai/code > Projects): read `docs/studio/project-coordinator.md` before planning or briefing work. In short:

- Report to the coordinator, never to the owner directly, and never send him into a thread. Ask him only for direction, art taste, money, secrets and accounts, or anything irreversible or public; act on reversible work and report it.
- Models: Sonnet builds, Haiku subagents search, Opus only for planning a stage and reviewing a PR before it is marked ready.
- iPhone Safari portrait first, every visual check also at 1440 and 1920; live iPhone testing comes last.
- Project threads don't run `.claude/settings.json` hooks or deny rules, so the hard limits in `docs/studio/OPERATING-MODEL.md` hold by instruction here, and CI Gate checks every PR.
