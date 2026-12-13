---
name: github-rest
description: Open, check, merge and debug pull requests in career-os with REST through gh api, because the cloud-session GitHub proxy rejects GraphQL (gh pr create, merge, checks, ready and gh issue fail). Use when you need to open a PR, read CI, read a failed CI log, or merge.
---

# GitHub through REST

The recipes, with copy-paste commands, are in [`docs/runbooks/cloud-sessions.md`](../../../docs/runbooks/cloud-sessions.md). Read it, then follow it.

Rules that matter (AGENTS.md rules 4, 5 and 9):

- Never push to `main`, never force-push. Branch off `main`, open a ready PR through Agent PR (it arms auto-merge), wait for **CI Gate**.
- Write PR bodies, commit messages and merge messages to a file with the Write tool, then pass them with `--input`, `-F body=@file` or `git commit -F`. No heredocs.
- Merge only when `CI Gate` is `success`. Stop for the owner on scope, Access policy, secrets or tokens, money or personal data, and on any `infra-apply` approval.
- Do not paste CI logs into PRs or issues unread: the repository is public.
