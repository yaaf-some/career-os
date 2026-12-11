# Runbooks

| Task | Runbook |
|---|---|
| First-time setup of the whole stack | [bootstrap.md](bootstrap.md) |
| Ship a change, roll back, handle migrations | [deploy.md](deploy.md) |
| Risk tiers, the Risk Gate, approving a high-risk PR or release | [change-control.md](change-control.md) |
| The reviewer agent's second opinion on high-risk PRs (opt-in, paid) | [reviewer-agent.md](reviewer-agent.md) |
| Change infra (plan in PR, gated apply) | [infra.md](infra.md) |
| Rotate tokens and secrets | [secrets.md](secrets.md) |
| Restore the database | [d1-restore.md](d1-restore.md) |
| Import the earlier app's data | [import.md](import.md) |
| Locked out, 401/403/503 | [access-troubleshooting.md](access-troubleshooting.md) |
| Open, check and merge PRs and read CI from a cloud session | [cloud-sessions.md](cloud-sessions.md) |
| Measure extraction quality on the golden set (a model or prompt change) | [golden-set.md](golden-set.md) |
| Stay inside the free plan: the usage meter, paused scans, refused AI calls, the plan check | [free-plan.md](free-plan.md) |
| The locked audit export, its hash chain, and the daily Access login alerts | [audit-export.md](audit-export.md) |
| Put the Today briefing on the phone's home or lock screen (Scriptable) | [widget.md](widget.md) |
| Add a job found on LinkedIn, Indeed or anywhere; share to the app; how duplicates are caught | [add-a-job.md](add-a-job.md) |
| Get LinkedIn, Indeed and Glassdoor job-alert emails into the search (Email Routing, the jobs@ address) | [job-alerts.md](job-alerts.md) |

How runbooks are written, reviewed and drilled: [STANDARD.md](STANDARD.md), grounded in [RESEARCH.md](RESEARCH.md). Each runbook's status is its drill record: a step is verified only when its run was captured; everything else says `UNVERIFIED`.

Format for every runbook: **When**, **Preconditions**, **Steps** (copy-pasteable), **Verify**, **Rollback**.
