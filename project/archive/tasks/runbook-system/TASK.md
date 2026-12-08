# runbook-system — Operational Runbooks System & Initial Set

## Why

`career-os` had operational procedures scattered across `docs/system/`, `docs/adr/`, and `scripts/` without a unified runbook standard, verification status, or drill log. This slice establishes `docs/runbooks/RESEARCH.md`, `docs/runbooks/STANDARD.md`, and the initial three career-os runbooks with real drill output.

## Done when

- [x] `docs/runbooks/RESEARCH.md` written with cited primary sources
- [x] `docs/runbooks/STANDARD.md` defines the template and review checklist
- [x] Initial runbooks (`deploy-and-rollback.md`, `sqlite-backup-and-restore.md`, `ai-bridge-and-tailscale-triage.md`) written and drilled
- [x] `scripts/pii-scan.sh` passes and `CI Gate` is green
- [x] `check.md` written with `pass`

## Verify

```bash
bash scripts/deploy.test.sh && bash scripts/restore-drill.sh && bash scripts/pii-scan.sh origin/main
```