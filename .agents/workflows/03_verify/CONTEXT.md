# Stage 03: Verify & PR (`03_verify/`)

## Job
Prove all checks green, commit via scratchpad message, open a ready PR off `main` through the Agent App (it arms auto-merge), and monitor `CI Gate`.

## Read Scope
- `docs/runbooks/cloud-sessions.md` (REST `gh api` usage and Agent PR dispatch)
- `AGENTS.md` rules 3 and 4

## Process
1. Run focused checks during iteration. For the final pass choose one mode of `bash .agents/workflows/03_verify/check.sh`. Use `core` for lint, typecheck, tests and build, `web` to include E2E, `world` to include E2E and six look-dev presets, or `hud` for controls over the scene. Inspect every captured PNG. Compare HUD text, backgrounds and touch targets with the matching clean frames, especially against dark cliffs. The script reports timings, stops at failure and prints a bounded summary. Run the failing command directly for full diagnostics. Include applicable workflow and hook tests separately.
2. Write commit message to scratch file and commit (`git commit -F <file>`). Push branch.
3. Write PR body (matching `.github/pull_request_template.md`, including `Made by`) to scratch file and dispatch `.github/workflows/agent-pr.yml` via `gh api` (base is always `main`; add `inputs[draft]=true` only for work in progress).
4. Poll commit `check-runs` until `CI Gate` completes. Fix any failure on the branch; auto-merge lands the PR (a protected path waits for the owner's approval).

## Verification Gate
All local suites pass; PR opened as `career-os-agent-ys[bot]`; `CI Gate` green and the PR merged (or, for a CODEOWNERS path, awaiting the owner's review).
