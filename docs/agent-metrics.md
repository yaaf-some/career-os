# Agent metrics

Most of Career-OS is written by AI coding agents (Claude Code sessions) under the rules in `AGENTS.md`. These numbers show how that work holds up once merged, and where the rules need tightening. A workflow counts them every Monday for the week before and posts them as a comment on the open "Agent metrics" issue (`.github/workflows/agent-metrics.yml`, `.github/scripts/agent-metrics.sh`). Run it by hand from Actions → Agent metrics → Run workflow.

## First week (2026-12-04 to 2026-12-11)

Counted from the repository on 2026-12-11, before the workflow existed:

| | |
|---|---|
| PRs merged | 191: 118 by agents, 64 by people, 9 by bots |
| Agent PRs fixed or reverted within 7 days | 25 (21%) |
| Reverts | 0 |
| Failed CI runs per agent PR | 0.1 on average; 112 of 118 passed first time |
| Agent PR open to merge (median) | 2 min |
| Brief opened to merge (median) | no agent PR linked a brief |

What it says: agent PRs almost always pass CI first time and merge within minutes, because agents merged their own low-risk PRs; about one in five then needed a follow-up fix. Risk tiers (`docs/runbooks/change-control.md`) and agent briefs, which give each PR a brief to be timed from, are the changes meant to move these numbers.

## How each number is counted

- **Agent PR:** opened by the agent App (`career-os-agent-ys[bot]`, or the repository variable `AGENT_LOGIN`; ADR-030), or not a bot, and its branch starts with `claude/`, a commit in it was written by Claude (author `noreply@anthropic.com`, or a `Co-Authored-By: Claude` or `Claude-Session:` trailer), or its body has the Claude Code footer or a `- Agent:` line (the PR template's Made by section). PRs from before agents signed their work, and PRs from other tools, count as by people.
- **Bot PR:** any other author whose login ends in `[bot]` (Dependabot).
- **Fixed or reverted within 7 days:** a later PR, merged within 7 days, whose title starts with "fix" or "revert", and that touches a file the agent PR touched (Markdown files aside, since nearly every PR updates the docs) or names it (`#n`). This is a heuristic: it misses a fix with another title and can count a fix of something older in the same file.
- **Reverts:** PRs whose title starts with "Revert".
- **Failed CI runs per agent PR:** failed runs of the CI workflow for the PR before it merged. GitHub links most runs to their PR; a run it did not link counts when it ran on the PR's branch while the PR was open.
- **Open to merge:** from the PR being opened to it being merged.
- **Brief opened to merge:** from the issue the PR links (Closes, Fixes, Resolves, Refs or `Brief: #n`) being opened to the PR being merged.

The report counts only. It never names a person and never copies a PR's text, because the repository is public.
