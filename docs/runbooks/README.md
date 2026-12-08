# career-os Operational Runbooks

Standardized, executable procedures for deploying, backing up, restoring, and triaging `career-os`.

- [RESEARCH.md](RESEARCH.md) — Industry SRE, incident management, and cloud operational excellence findings with cited sources.
- [STANDARD.md](STANDARD.md) — Runbook standard, required sections, review checklist, and template (shared with Project Stator).

## Runbook Inventory

| Runbook | Scope | Automation | Last Drilled | Drill Status |
|---|---|---|---|---|
| [deploy-and-rollback.md](deploy-and-rollback.md) | `scripts/deploy.sh`, `slot-a`/`slot-b` Cargo cache, `:rollback` tags, `restore_hint` | Semi-automated | 2026-12-08 (`deploy.test.sh` only; live deploy unverified) | `PARTIAL` |
| [sqlite-backup-and-restore.md](sqlite-backup-and-restore.md) | `scripts/backup-db.sh` (`VACUUM INTO`, 14d), `scripts/restore-drill.sh` (Litestream/Garage), scratch & live restore | Semi-automated | 2026-12-08 (Litestream + nightly scratch restore verified; live overwrite unverified) | `PARTIAL` |
| [ai-bridge-and-tailscale-triage.md](ai-bridge-and-tailscale-triage.md) | `com.career-os.ai-bridge` (`launchd`), Ollama (`ADR-007`), Tailscale & host Caddy ingress | Manual | 2026-12-08 (read-only triage verified; service restarts unverified) | `PARTIAL` |
