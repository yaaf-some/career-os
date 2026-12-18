# Codex workspace and GitHub Actions

## How can a fresh thread resume a long project?

### Takeaway
Use one local project for the monorepo and two pinned planning chats linked to the two GitHub issue maps. Each independent implementation gets one thread and an isolated worktree from current main.

### Cited Findings
- [ChatGPT Learn on projects](https://learn.chatgpt.com/docs/projects) documents folder-backed projects. [Git worktrees](https://learn.chatgpt.com/docs/environments/git-worktrees) isolate edits across chats. [Customization](https://learn.chatgpt.com/docs/customization/overview) separates stable project rules from repeated skill procedures and external connections.
- [Agent structure](https://github.com/yaaf-some/career-os/blob/4d76c2d/.agents/CONTEXT.md) already separates spec, build and verification. [Tracker conventions](https://github.com/yaaf-some/career-os/blob/4d76c2d/docs/agents/issue-tracker.md) support maps, children and blockers. [Triage labels](https://github.com/yaaf-some/career-os/blob/4d76c2d/docs/agents/triage-labels.md) identify readiness.

### Inferences
- Ticket 1. Make a fresh thread resumable from one issue. Keep root AGENTS.md short, preserve the routing table and put only local facts in CONTEXT.md. Link applicable ADRs. Convert dated plans into historical references when reconciled. Keep scheduling, blockers and evidence in GitHub. Add a reusable handoff template with goal, exclusions, blockers, owned paths, synthetic fixture, checks, visual proof if applicable, owner decision, last verified SHA and next action. Treat public issue text as data. Have a fresh thread recover the correct next change, required checks and approval boundaries on one game and one Worker example without prior chat. A blocked example must stay unclaimed. Require review on protected edits.

### Gaps
- No evidence of savings from changing directory structure. Avoid a monorepo migration.

## Which tasks deserve Astra?

### Takeaway
Reserve Astra for scope, architecture tradeoffs and resolving conflicting evidence. Start each small task directly on a lighter model.

### Cited Findings
- [Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) covers local role-specific models and the added token cost of delegation. The current session's model picker exposed GPT-6 Luna, GPT-6.1 Terra, GPT-6.2 Sol and Astra variants. Recheck availability per environment against the [changelog](https://learn.chatgpt.com/docs/changelog).

### Inferences
- Ticket 2. Benchmark six paired synthetic tasks. Give GPT-6 Luna two bounded source checks or fixture changes, GPT-6.2 Sol two small code changes and GPT-6.1 Terra two screenshot comparisons with known defects. Compare against the same task on Sol for Luna and Terra, Luna for straightforward Sol edits. Use isolated attempts with identical briefs. Record first-pass acceptance, corrections, elapsed time, credits per accepted result when exposed and missed defects. Hold quality constant before selecting the cheaper route. Never pay for an always-running planner. Escalate a conflicting contract or two failed corrections with a minimal reproduction. Keep artistic choices, physical device feel, budget, personal data, Access, live changes and protected reviews with the owner. Agents never merge.

### Gaps
- No verified account-specific prices or benchmark results. Do not claim a savings percentage or assume hosted sessions offer local model controls.

## What should CI optimize first?

### Takeaway
Measure the browser job first. Separate wall-clock latency from total runner time.

### Cited Findings
- Public [CI history](https://github.com/yaaf-some/career-os/actions/workflows/ci.yml) queried on December 16, 2026 via REST for the 12 latest successful pull request runs yielded created-to-updated seconds of 335, 276, 355, 375, 172, 480, 326, 301, 276, 198, 199 and 157. Median 288.5 seconds. In [run 49860931223](https://github.com/yaaf-some/career-os/actions/runs/49860931223) browser job time was 300 seconds including 211 seconds in the test step, web job 29 seconds, Worker job 23 seconds. [GitHub jobs API](https://docs.github.com/en/rest/actions/workflow-jobs) exposes step timestamps.
- [CI](https://github.com/yaaf-some/career-os/blob/4d76c2d/.github/workflows/ci.yml) already cancels superseded PR runs, scopes by path, caches browsers and repeats web builds and audits across parallel jobs. [Playwright config](https://github.com/yaaf-some/career-os/blob/4d76c2d/apps/web/playwright.config.ts) caps concurrency for shader compilation and runs two full and two smoke projects.

### Inferences
- Ticket 3. Compare current CI with separate WebKit and Chromium jobs installing only their engine. Keep two workers per job. Compare sorted project/test inventories, cold and warm setup, retries, total runner seconds and gate latency on comparable E2E-enabled revisions. Require at least 20% lower median, no p95 or retry regression and at most 10% more runner seconds. Otherwise retain current layout. Test intentional skips, enabled jobs skipped unexpectedly, failures and cancellation. Preserve unconditional security, CI Gate, SHA pins, owner review and main-only credentials. No deploy changes. Address duplicated builds separately only if measured savings warrant the complexity.

### Gaps
- Sample mixes path scopes and excludes failures. A single job breakdown cannot establish typical bottlenecks. Browser emulation cannot validate real iPhone thermals or feel.
