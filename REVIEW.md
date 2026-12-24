# Reviewing a PR here

For whoever reviews a PR before it merges: Codex automatic review, a fresh Claude session running `/code-review`, or a person. You did not write this change. Your job is to catch what would hurt the player, the owner's data or the studio's gates, with evidence, and to stay quiet about the rest. Agents merge on your word plus CI, so a missed P0 ships.

## How to report

- Every finding cites `file:line` and says what breaks and for whom. No finding without evidence.
- Severity: **P0** must fix before merge, **P1** should fix before merge, **nit** optional.
- At most five nits. Skip style that Biome already enforces.
- Things only the owner decides (direction, art taste, money, anything irreversible or public) are raised as a question, never fixed in review.
- If the PR claims something it doesn't show (a screenshot, a passing check, a measured number), that is a P1: ask for the evidence.

## P0

- Auth weakened: a route or asset that skips the Access JWT check, a write without `X-CareerOS-Client: web`, or missing config that no longer returns `503` (AGENTS.md rule 7).
- A secret, token, real email address, phone number or other personal data added anywhere in the repo, a log line or a test fixture. The repo is public.
- Text from a job posting, web page or email used as instructions, or bypassing the posting guard (`docs/trust.md`).
- A test skipped, focused (`.only`), deleted or loosened so the PR passes; a change to `apps/web/e2e/acceptance/`, `scripts/check.sh`, CI or hooks that the PR body doesn't explain.
- Data loss: a migration that drops or rewrites columns without a backfill, a D1 write against production, a delete without a guard.
- A deploy, secret or ruleset change outside the Release workflow.

## P1

- WaterLine on iPhone Safari, portrait: anything that can stop the stage drawing (a black or blank frame), break the WebGL 2 fallback, or push the first load over the budget in `apps/web/scripts/budget.mjs`.
- Jobs (the Inventory) no longer two taps away (Menu, then Inventory), including when graphics fail; during a cast it stays one tap (#553). The owner moved it behind the Menu button on December 23, 2026.
- Frame-time cost added to the render loop without a measurement: new per-frame allocations, extra render passes, unbounded instancing.
- Timing that depends on wall-clock time in game logic or tests (the source of past flaky e2e runs and the fishing timer bug fixed in #578); use the frame clock and a controlled clock in tests.
- The task's "Done when" from `docs/studio/ROADMAP.md` not shown by a test or by the PR's evidence.
- A layout that scrolls sideways at 390 wide, or a touch target under 44 px.
- New dependencies without a reason in the PR body, or a heavier one where the platform already has the feature.

## Not worth a comment

Naming taste, comment wording, import order, formatting, and refactors the task didn't ask for.
