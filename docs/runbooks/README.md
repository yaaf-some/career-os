# Runbooks

| Task | Runbook |
|---|---|
| First-time setup of the whole stack | [bootstrap.md](bootstrap.md) |
| Ship a change, roll back, handle migrations | [deploy.md](deploy.md) |
| CODEOWNERS, CI Gate, auto-merge, approving a protected-path PR or release | [change-control.md](change-control.md) |
| Rotate tokens and secrets | [secrets.md](secrets.md) |
| Restore the database | [d1-restore.md](d1-restore.md) |
| Import the earlier app's data | [import.md](import.md) |
| Locked out, 401/403/503 | [access-troubleshooting.md](access-troubleshooting.md) |
| Cloud-first verification, native evidence, publish and read CI | [cloud-sessions.md](cloud-sessions.md) |
| Run the same pinned rules checks as CI on Mac or Linux | [rules-toolchain.md](rules-toolchain.md) |
| Verify optional native language toolchains before experiments | [toolchains.md](toolchains.md) |
| Calibrate exact GLBs and check static route/sight geometry | [asset preflight](../../experiments/asset-preflight/README.md) |
| Measure extraction quality on the golden set (a model or prompt change) | [golden-set.md](golden-set.md) |
| Stay inside the free plan: the usage meter, paused scans, refused AI calls, the plan check | [free-plan.md](free-plan.md) |
| Put the Today briefing on the phone's home or lock screen (Scriptable) | [widget.md](widget.md) |
| Add a job found on LinkedIn, Indeed or anywhere; share to the app; how duplicates are caught | [add-a-job.md](add-a-job.md) |
| Capture WaterLine on Mac GPU using the regular or verified portable build | [shots.md](shots.md) |
| Look things up and read the live Cloudflare account from an agent session (Code Mode) | [cloudflare.md](cloudflare.md) |

Each runbook's status is its drill record: a step is verified only when its run was captured; everything else says `UNVERIFIED`.

Format for every runbook: **When**, **Preconditions**, **Steps** (copy-pasteable), **Verify**, **Rollback**.
