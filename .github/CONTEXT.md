# CI/CD & Change Control (`.github/`)

## Job
Automated verification (`CI Gate`), review by CODEOWNERS only, enforced by the `main` ruleset (kept true by code and proven by a canary, `ADR-041`), Agent App PR + instant auto-merge, runtime-scoped release, and production Infra -> Deploy -> Conformance release orchestration.

## Read Scope
- `docs/runbooks/change-control.md` & `docs/runbooks/cloud-sessions.md`
- `docs/adr/ADR-030`–`038` (App identity, gates, approval carry-over, Secrets Store & hybrid CI)

## Invariants
- **Strict fail-closed gates:** Every workflow change touches `.github/`, so it is owner-reviewed (`CODEOWNERS`); everything not listed there auto-merges on `CI Gate`. Pipe steps must use `set -euo pipefail`; actions are SHA-pinned; `zizmor` and `gitleaks` must pass.
- **No secret leakage on PRs:** Branches never receive write tokens. PR runs never plan infra (`infra.yml` runs on `main` only), and every secret but `GITHUB_TOKEN` is read only by a job in a `main`-only environment (`infra-plan`, `infra-apply`, `production`, `agent-pr`, `rulesets-apply`; `ADR-046`). `.github/scripts/secret-envs.py check` fails CI otherwise, and Ruleset conformance fails when one of those environments admits another branch. Reusable workflows declare no secrets: a declared one would take the caller's empty value over the environment's. Composite `.github/actions/setup-tofu` keeps caching disabled on credentialed `infra.yml`/`drift.yml` runs.
- **Caller permissions match:** Any `workflow_call` permission change must satisfy `.github/scripts/called-permissions.test.sh`.
- **`.github/CODEOWNERS` is the one list of protected paths** (`#! rails` marks the agent-rail paths); the edit hook reads it through `.github/scripts/codeowners.sh`. Never add a second list.
- **The ruleset is code:** `.github/rulesets/main.json` and `.github/repo-settings.json` are applied by `rulesets.yml` and checked by `ruleset-conformance.yml` (drift plus two canary PRs). Agent PR and the Auto-merge sweep arm auto-merge only while `ruleset.sh ready` passes.

## Write Scope
- `.github/workflows/*.yml`, `.github/actions/*/action.yml`, `.github/scripts/*.{sh,test.sh}`, `.github/credentials.json` (names/dates only — never token values).

## Verification Gate
```sh
set -euo pipefail
for t in .github/scripts/*.test.sh; do bash "$t"; done
shellcheck .github/scripts/*.sh
```
