# Stage 03: Verify & PR (`03_verify/`)

## Job
Prove all checks green, commit via scratchpad message, open a stacked draft PR through the Agent App, and monitor `CI Gate`.

## Read Scope
- `docs/runbooks/cloud-sessions.md` (REST `gh api` usage and Agent PR dispatch)
- `AGENTS.md` rules 3 and 4

## Process
1. Run domain verification gates (`apps/web/`, `apps/worker/`, `infra/scripts/*.test.sh`, `.github/scripts/*.test.sh`, `.claude/hooks/*.test.sh`).
2. Write commit message to scratch file and commit (`git commit -F <file>`). Push branch.
3. Write PR body (matching `.github/pull_request_template.md`, including `Made by`) to scratch file and dispatch `.github/workflows/agent-pr.yml` via `gh api` (setting `base` for stacked PRs).
4. Poll commit `check-runs` until `CI Gate` and `Risk Gate` complete. Fix any failure on the branch.

## Verification Gate
All local suites pass; PR opened as `career-os-agent-ys[bot]`; `CI Gate` green (`Risk Gate` green for `low`/`medium`, awaiting owner review for `high`).
