# Infrastructure (`infra/`)

## Job
OpenTofu configuration managing Cloudflare Access (owner passkey + service tokens), WAF rate limit, zone hardening/DNSSEC, D1 database, Email Routing, and Secrets Store.

## Read Scope
- `docs/runbooks/infra.md` (plan/apply flow, plan gate, drift recovery)
- `docs/runbooks/secrets.md` & `docs/adr/ADR-033-pr-approval-covers-the-plan.md`

## Invariants
- **CI-only state & apply:** Never run `tofu apply` locally. State lives encrypted in R2 (`backend.tf` + client-side AES-GCM).
- **No secrets in `.tf` or git:** Sensitive values enter only via CI `TF_VAR_*` / environment variables; plans must pass `scripts/plan-gate.sh` (destroys/replaces fail without `allow-destroy` label).
- **Owner approval required:** Every file under `infra/` is a CODEOWNERS path; production applies run only after PR plan-fingerprint match or `production-approval` (`ADR-033`).

## Write Scope
- `.tf` modules, `scripts/*.sh`, and test suites `scripts/*.test.sh`.

## Verification Gate
```sh
set -euo pipefail
for t in infra/scripts/*.test.sh; do bash "$t"; done
shellcheck infra/scripts/*.sh
# CI Gate runs: tofu fmt -check -recursive && tofu init -backend=false && tofu validate
```
