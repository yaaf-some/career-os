# Stage acceptance tests

One spec per roadmap stage (`stage-1.spec.ts`, …). Each holds what must stay true while agents work through that stage unattended: the stage's "Done when" items that a browser can check.

They run with the rest of the Playwright suite (`pnpm e2e`, CI's e2e job). The folder is owner-locked in `.github/CODEOWNERS` and denied to Claude edits in `.claude/settings.json`, so a session cannot weaken a gate to get a green run. A task's own tests live next to its code; a new gate test goes in its own PR for the owner to review.

Why here and not a root `tests/acceptance/`: pnpm installs `@playwright/test` and the shared fixtures under `apps/web`, so a root folder couldn't import them without a second Playwright setup.

These tests are evidence, not acceptance. A stage is accepted on the owner's iPhone (`docs/studio/OPERATING-MODEL.md`).
