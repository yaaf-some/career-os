# ADR-031: GitHub enforces the gates, with no bypass for anyone

> Amended by ADR-040 and ADR-041 (2026-12-13): scoped CODEOWNERS review replaces the Risk Gate; the ruleset is code.

- **Status:** proposed, 2026-12-11. The code side is in this PR; the owner's settings steps below are not done yet.
- **Builds on:** ADR-030 (the agent App opens agent PRs), `docs/runbooks/change-control.md`.

## Context

Claude sessions reach GitHub through the owner's own connected account, which is the repository admin. Since ADR-030 and #347, an agent may merge a high-risk PR once the owner approved its latest commit and both gates are green. What holds an agent to that today is the agent guard (`.claude/hooks/guard.sh`) and `AGENTS.md`, not GitHub.

Reading the live settings on 2026-12-11 showed the gap is wider than the docs said:

- The live ruleset is **"Protect main"** (id 28168874, set up 2026-12-05). It has no bypass list, but it requires only **CI Gate**. `.github/rulesets/main.json`, which requires both gates, was never applied.
- Classic branch protection on `main` also requires CI Gate, with **"Do not enforce on admins"** (`enforce_admins: false`). That admin exemption is the "bypass" the owner has used.
- **Risk Gate is not a required check anywhere.** A red Risk Gate has never blocked a merge; the owner's approval was enforced only by people and the guard.
- **Auto-merge is on** for the repository. Turned on for a high-risk PR, it would merge as soon as CI Gate is green, without the owner's approval.

## Options

| | A. Sessions sign in as a machine user (write, not admin) | B. Make the gates apply to admins too | C. Keep it as it is |
|---|---|---|---|
| Who enforces the owner's approval | GitHub | GitHub | the guard and AGENTS.md |
| Can a session still change the rules | no | yes, as admin, by editing the ruleset (in the audit log, refused by the guard) | yes, and merging past Risk Gate needs no edit at all |
| What it takes | a second GitHub account connected to its own Claude account; this repository cannot set which account a session uses | two settings changes by the owner | nothing |
| Owner's own high-risk changes | approved as usual | opened through Agent PR, then approved like an agent's | merged past the red Risk Gate |

B is recommended now. A is the full fix and stays open: it needs a change in how Claude sessions connect to GitHub, not in this repository.

## Decision

1. **One ruleset, both gates, no bypass.** `.github/rulesets/main.json` is the ruleset as it should be live: name "Protect main", required checks **CI Gate and Risk Gate**, squash merges only, linear history, conversations resolved, no deletion or force-push, and an empty bypass list. A ruleset with no bypass applies to admins, so no one, the owner's account included, merges past a red Risk Gate.
2. **Classic branch protection goes.** Its admin exemption is a second door around the ruleset. The ruleset already covers everything it holds.
3. **The owner's own high-risk changes go through Agent PR.** GitHub does not let anyone approve their own PR. The owner dispatches **Agent PR** for his branch (any `claude/`, `platform/`, `feat/`, `fix/` or `docs/` name), so the App is the author and he approves it like an agent's. Dependabot PRs are authored by Dependabot, so he approves them directly.
4. **Agents merge by turning on auto-merge.** Once both gates are required, auto-merge only merges after the owner's approval turns Risk Gate green, so an agent never needs a merge call: it turns on auto-merge (`gh api -X PUT repos/$REPO/pulls/N/ccr/auto_merge -f merge_method=squash`) and GitHub does the rest. The guard refuses to turn on auto-merge while `main` does not require both gates, because until then auto-merge would skip the owner. The pinned merge call from #347 stays as a fallback.
5. **Watch the fix rate.** The weekly agent metrics (`docs/agent-metrics.md`) count fixes and reverts after agent merges. If that share rises after this change, tighten the rule the fixes point to before giving agents more.

## Owner steps (once, in this order)

Preconditions: signed in to GitHub as the owner, in a terminal with `gh`, with this PR merged.

1. **Finish or move the PRs opened under your account first.** After step 2, a high-risk PR under your account can no longer merge. On 2026-12-11 that is #334, #336, #338 and #342; merge them first, or ask an agent to reopen them through Agent PR. Dependabot's #330 and #331 are not affected.
2. **Apply the ruleset** over the live one (it keeps its id):
   ```
   gh api -X PUT repos/yaaf-some/career-os/rulesets/28168874 --input .github/rulesets/main.json
   ```
3. **Remove classic branch protection:**
   ```
   gh api -X DELETE repos/yaaf-some/career-os/branches/main/protection
   ```

**Verify:**
- `gh api repos/yaaf-some/career-os/rules/branches/main --jq '[.[] | select(.type == "required_status_checks") | .parameters.required_status_checks[].context]'` prints `["CI Gate","Risk Gate"]`.
- `gh api repos/yaaf-some/career-os/branches/main/protection` answers 404 "Branch not protected".
- `gh api repos/yaaf-some/career-os/rulesets/28168874 --jq .current_user_can_bypass` prints `"never"`.
- The next agent PR: the agent turns on auto-merge, Risk Gate stays red, and GitHub merges it only after you approve.

**In an emergency** (a fix that cannot wait for a review): set the ruleset's enforcement to `disabled` in Settings → Rules → Rulesets → Protect main, merge, and set it back to Active. Both changes are in the audit log.

**Rollback:** remove the Risk Gate line from a copy of `.github/rulesets/main.json` and PUT that copy to the same ruleset. That returns to the old state; classic protection is not needed again, since the ruleset still requires CI Gate. Agents then stop turning on auto-merge (the guard refuses it).

## Consequences

- (+) GitHub, not a local hook, stops anything high-risk from reaching `main` without the owner's approval of that exact commit, whoever merges it.
- (+) Agents never call merge on a high-risk PR; auto-merge waits for the owner.
- (+) The repository's ruleset file matches what is live, so drift is visible.
- (−) The owner opens his own high-risk PRs through Agent PR, one dispatch per PR.
- (−) A session is still an admin, so it could edit the ruleset itself. The guard refuses ruleset and branch-protection writes, and any edit is in the audit log. Closing that needs option A.
