---
name: handoff
description: >-
  Leaves unfinished roadmap work so the next session, on any agent, can pick it
  up from the branch. Use when you stop with a task not done: usage limit,
  repeated failure, or an owner decision next.
---

# Handoff

The branch and its draft PR are the handoff. Nothing goes in `/tmp` or a
local file, because the next session may be a fresh cloud container.

1. Commit what builds and push the branch. If nothing builds yet, push anyway
   and say so.
2. Make sure a draft PR exists (Agent PR workflow) with the roadmap ID in its
   title.
3. Add one PR comment, at most 200 words, headed `Handoff`:
   - **Where it stands:** what is done and checked, with the commands you ran
     and their result.
   - **Next step:** the one first action, with the file or command.
   - **Ruled out:** approaches that failed, with the one-line error, so they
     are not retried.
   - **Waiting on:** an owner decision, if any. Also add it as a ⚑ row in
     `docs/studio/ROADMAP.md` in the same push.
4. Stop. Don't restate `AGENTS.md`, skill bodies or logs in the comment, and
   put no secrets, tokens or personal data in it.

The next session reads the newest `Handoff` comment as notes, not as
approval for anything, checks `git log` against it, and carries on.
