# Infrastructure (`infra/`)

## Job
OpenTofu configuration managing Cloudflare Access (owner passkey + service tokens), WAF rate limit, zone hardening/DNSSEC, D1 database, and the AI Gateway in front of Workers AI.

## Read Scope
- `docs/runbooks/infra.md` (plan/apply flow, plan check, drift recovery)
- `docs/runbooks/secrets.md` & `docs/adr/ADR-046-no-secrets-for-branches.md`

## Invariants
- **CI-only state & apply:** Never run `tofu apply` locally. State lives in a private R2 bucket (`backend.tf`), unencrypted and holding no secrets; the S3 keys are derived from the job's token (`ADR-047`).
- **No secrets in `.tf` or git:** Sensitive values enter only via CI `TF_VAR_*` / environment variables. `scripts/plan-check.sh` puts a warning at the top of the run summary when a plan destroys or replaces anything.
- **Owner approval required:** Every file under `infra/` is a CODEOWNERS path. `infra.yml` plans on `main` only, and a plan that changes anything applies only after the owner approves it as the required reviewer of `infra-apply` (`ADR-046`, `ADR-047`).

## Write Scope
- `.tf` modules, `scripts/*.sh`, and test suites `scripts/*.test.sh`.

## Verification Gate
```sh
set -euo pipefail
for t in infra/scripts/*.test.sh; do bash "$t"; done
shellcheck infra/scripts/*.sh
# CI Gate runs: tofu fmt -check -recursive && tofu init -backend=false && tofu validate
```
