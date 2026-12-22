---
name: github-rest
description: Open, check, merge and debug pull requests in career-os with REST through gh api, because the cloud-session GitHub proxy rejects GraphQL (gh pr create, merge, checks, ready and gh issue fail). Use when you need to open a PR, read CI, read a failed CI log, or merge.
---

# GitHub through REST

The recipes, with copy-paste commands, are in [`docs/runbooks/cloud-sessions.md`](../../../docs/runbooks/cloud-sessions.md). Read it, then follow it.

Rules that matter (AGENTS.md rules 4 and 5):

- Never push to `main`, never force-push. Branch off `main`, open a draft PR through Agent PR, and mark it ready once checks, review and evidence are in (art taste or direction waits for the owner's yes).
- Write PR bodies, commit messages and merge messages to a file with the Write tool, then pass them with `--input`, `-F body=@file` or `git commit -F`.
- GitHub merges through auto-merge. Merge yourself only in the one Project-thread case in [`OPERATING-MODEL.md`](../../../docs/studio/OPERATING-MODEL.md#merging). Stop for the owner on scope, Access policy, secrets or tokens, money or personal data, and on any `infra-apply` approval.
- Do not paste CI logs into PRs or issues unread: the repository is public.
