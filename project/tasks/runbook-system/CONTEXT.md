# Contract — runbook-system

## Inputs

- `docs/system/deploy-and-edge.md`
- `docs/system/data-and-storage.md`
- `docs/system/ai-and-fit.md`
- `docs/adr/ADR-002-ai-bridge-cli-isolation.md`, `ADR-007-local-only-ai.md`, `ADR-014-ci-returns-to-github.md`
- `scripts/deploy.sh`, `scripts/backup-db.sh`, `scripts/restore-drill.sh`
- `deploy/launchd/*.plist.example`, `deploy/caddy/Caddyfile.example`, `docker-compose.yml`

## May touch

- `docs/runbooks/**`
- `docs/INDEX.md`
- `project/tasks/runbook-system/**`

## Check

Run `bash scripts/deploy.test.sh`, `bash scripts/restore-drill.sh`, and `bash scripts/pii-scan.sh origin/main`, then write `check.md`.
