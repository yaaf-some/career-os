# ADR-036: Auto-merge is always on for agent PRs, turned on by the agent App

> Amended by ADR-040 and ADR-041 (2026-12-13): scoped CODEOWNERS review replaces the Risk Gate; the ruleset is code.

- **Status:** accepted, 2026-12-11 (the owner: "Let the App merge", so auto-merge stays on and the owner's approval is the only step).
- **Amends:** ADR-030 point 1 (the App's permissions) and the stacking in `agent-pr.yml`.

## Context

The owner's approval is meant to be the only step (ADR-032): GitHub merges an approved PR once CI Gate and Risk Gate are green. On 2026-12-11 five approved, green WaterLine PRs (#354 to #359) sat unmerged, because:

- they were a linked GitHub stack, and GitHub answers "Auto-merge is not supported for stacked pull requests";
- GitHub's merge queue does take stacks, but only in repositories owned by an organization, and this one belongs to a personal account;
- a plain PR on the branch below loses auto-merge when GitHub moves it onto `main` (GitHub turns auto-merge off when a PR's base changes);
- a workflow could turn it back on, but a merge made through the workflow's own `GITHUB_TOKEN` does not start other workflows, so Release would never run.

## Decision

1. Agent PR no longer links layers as a GitHub stack. A layer is a plain PR on the branch of the PR below; when that one merges and its branch is deleted, GitHub moves the layer onto `main`.
2. A new workflow, Auto-merge (`.github/workflows/auto-merge.yml`), turns auto-merge on (squash) as the agent App for every open, non-draft PR the App opened into `main`. It runs after every Risk run (a PR opened, pushed, marked ready or reviewed) and every 15 minutes, which covers GitHub moving a layer onto `main`. It starts from `workflow_run`, not `pull_request_target`, which GitHub blocks by default on public repositories, so the copy on `main` always runs. It turns auto-merge on only if the head is still the commit it saw. GitHub refuses to turn auto-merge on for a PR that can already merge (every gate already passed); the workflow then merges it straight away as the App, pinned to the same commit, and the ruleset still checks the gates at that merge. It never checks out or runs the PR's code, and its key stays in the `agent-pr` environment, which only `main` may use.
3. The App's repository permission **Contents** goes from Read-only to **Read and write**, because GitHub merges an auto-merge PR as whoever turned it on, and that actor needs write access. Pull requests stay Read and write; nothing else is added.

## What stays safe

- `main` still requires CI Gate and Risk Gate with no bypass (ADR-031). Risk Gate needs the owner's approval of the exact commit for a high-risk change, so the App can only land what the owner approved. The App cannot approve.
- With Contents write the App could push to branches other than `main`. Its key is used only by workflows that run from `main` (Agent PR, Auto-merge), neither of which pushes.
- Dependabot PRs and PRs under the owner's own account are left as they are.

## Owner step (once)

In GitHub: Settings → Developer settings → GitHub Apps → `career-os-agent-ys` → Permissions & events → Repository permissions → Contents → **Read and write** → Save changes. Then accept the new permission on the installation (GitHub shows a "review request" on the App's installation page and sends an email). Until then, Auto-merge cannot mint its token and says so in a warning, and sessions keep turning auto-merge on themselves as before.
