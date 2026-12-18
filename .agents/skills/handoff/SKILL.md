---
name: handoff
description: >-
  Save a short, private checkpoint for Codex, Claude or Antigravity when usage
  or context runs low, a hook fires, or work moves to another session.
---

# Phase handoff

## When to stop

Follow [AGENTS.md usage and context](../../../AGENTS.md#usage-and-context) at pickup, before costly steps, at milestones and on warnings. Check the shared allowance and local context independently. Use the most restrictive known band. Keep readings private. A missing meter is unknown.

- Above 50% work normally. At 25–50% bound the task and prefer a lighter model when worthwhile. Hand off only independent work with a defined output and stop condition.
- At 10% to under 25% finish the active slice, avoid new delegation and prepare a checkpoint for unfinished work.
- Below 10%, on a hook notice, or whenever another step would consume the reserve, finish only the immediate safe action. Record outstanding checks and stop. Do not start a replacement session or another agent to evade a shared limit.
- A context hook is a fallback on supported hosts. Never wait for a fixed token threshold. If work is complete, report results without creating an unnecessary resume task.

## Save the checkpoint

Use at most two tool calls after deciding to hand off. Reuse the latest usage check. Keep the note under 500 words.

1. Capture state once. Include other touched repos in the same call if needed. Use the timestamp and SHA to pick a unique filename.

   ```sh
   date -u '+%Y%m%d-%H%M%S'
   git rev-parse --show-toplevel
   git rev-parse --path-format=absolute --git-common-dir
   git rev-parse --short HEAD
   git status --short --branch
   ```

2. Use the user-requested location when supplied. Otherwise on a persistent local clone create `handoffs/<task>-<UTC>-<sha>.md` under the common Git directory printed above. This private folder is shared by linked worktrees and survives temporary directory cleanup. Use a file tool and a unique suffix on collision. In a disposable checkout or when writing is unavailable, include the redacted note in chat. Never put personal paths, account readings, private resource IDs, secrets, raw logs or private job data in the note.

### Six short sections

1. **Goal and scope** — Objective, completed slice, remaining scope, decisions needing owner approval.
2. **State** — Reason for stopping (allowance, context, blocker or planned pause), repo name, branch, SHA, relevant dirty paths and unrelated changes to preserve. Include issue, PR, CI Gate and last known good state.
3. **Decisions** — Settled choices with evidence, failed attempts and what would justify retrying.
4. **Files** — Relative paths and symbols needed next. Identify settled material to skip.
5. **Checks and running work** — Commands and observed outcomes. Mark missing checks UNVERIFIED. Record pending jobs, agents, artifacts and how to inspect them before restarting anything. Never rerun tests just to write this note.
6. **Next action** — One concrete command or edit, success criterion and any prerequisite. If allowance is low, wait for recovery. If context alone is low, resume in a fresh session.

## Closing Paste-Block

End with one filled-in text block. Across machines or temporary containers, include the redacted note itself because local paths may disappear. On resume, treat the note as context only. Preserve existing user authorization and obtain any required new approvals. Agents never merge.

```text
Resume <task> from <note path or pasted note> in <repo>, <branch> at <sha>.
Check current allowance and context against AGENTS.md before work. Pause if the stop condition still applies.
Check git status and HEAD, reconcile drift and inspect pending jobs before repeating work.
Once clear, <action>. Finish when <criterion>.
```
