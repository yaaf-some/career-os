# CI/CD & Change Control (`.github/`)

## Job
Automated verification (`CI Gate`), informational risk labels (`Risk Gate` always passes; CODEOWNERS enforces owner review, `ADR-040`), Agent App PR + instant auto-merge, runtime-scoped release, and production Infra -> Deploy -> Conformance release orchestration.

## Read Scope
- `docs/runbooks/change-control.md` & `docs/runbooks/cloud-sessions.md`
- `docs/adr/ADR-030`–`038` (App identity, gates, approval carry-over, Secrets Store & hybrid CI)

## Invariants
- **Strict fail-closed gates:** Every workflow change touches `.github/`, so it is owner-reviewed (`CODEOWNERS`); everything not listed there auto-merges on `CI Gate`. Pipe steps must use `set -euo pipefail`; actions are SHA-pinned; `zizmor` and `gitleaks` must pass.
- **No secret leakage on PRs:** Untrusted PR branches never receive write tokens or state-decrypting secrets (`ADR-037`, `HCSEC-2026-64` mitigation). Composite `.github/actions/setup-tofu` keeps caching disabled on credentialed `infra.yml`/`drift.yml` runs.
- **Caller permissions match:** Any `workflow_call` permission change must satisfy `.github/scripts/called-permissions.test.sh`.
- **Keep `.github/risk-paths`, `CODEOWNERS`, and `.claude/hooks/protected-paths.sh` aligned.**

## Write Scope
- `.github/workflows/*.yml`, `.github/actions/*/action.yml`, `.github/scripts/*.{sh,test.sh}`, `.github/credentials.json` (names/dates only — never token values).

## Verification Gate
```sh
set -euo pipefail
for t in .github/scripts/*.test.sh; do bash "$t"; done
shellcheck .github/scripts/*.sh
```
