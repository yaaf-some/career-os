# CI/CD & Change Control (`.github/`)

## Job
Automated verification (`CI Gate`), review by CODEOWNERS only, enforced by the `main` ruleset (`ADR-041`), Agent App PR + instant auto-merge, runtime-scoped release, and production Deploy.

## Read Scope
- `docs/runbooks/change-control.md` & `docs/runbooks/cloud-sessions.md`
- `docs/adr/ADR-030`–`046` (App identity, gates, `main`-only secrets)

## Invariants
- **Strict fail-closed gates:** Every workflow change touches `.github/`, so it is owner-reviewed (`CODEOWNERS`); everything not listed there auto-merges on `CI Gate`. Pipe steps must use `set -euo pipefail`; actions are SHA-pinned; `zizmor` and `gitleaks` must pass.
- **Rules toolchain:** The mandatory rule lane uses the reviewed artifact lock and private wrapper described in [rules-toolchain.md](../docs/runbooks/rules-toolchain.md). Actual `scripts/check.sh --rules` is unchanged; missing/mismatched pinned tools fail closed without global installs or credentials.
- **Stateful acceptance:** Worker CI exercises the real ephemeral local D1 guarded-write race. The separate bounded WebKit voyage runs for Web or Worker changes; CI Gate rejects an unexpected skip or failure, and a machine-readable Playwright receipt requires one actual passed voyage (not a skipped or expected-failing test). Both use synthetic data, no production access.
- **No secret leakage on PRs:** Branches never receive write tokens. Only `production` (`CLOUDFLARE_API_TOKEN`, `CF_ACCOUNT_ID`, `ALLOWED_EMAIL`, `HEALTH_CHECK_CLIENT_*`) and `agent-pr` (`AGENT_APP_PR_KEY`) hold secrets, and both admit branch `main` only (`ADR-046`). `.github/scripts/secret-envs.py check` fails CI otherwise.
- **Deploy boundary:** the secretless build passes only bounded Worker/static asset data; the isolated deployment directory uses the exact main commit’s protected configuration, migrations, and separate frozen deploy-toolchain lock. Metadata is rebuilt from reviewed config; production secret mapping comes only after validation/dry run. Docs/test/workflow-only pushes skip deployment, and runtime releases anchor provenance to the last successful actual Deploy job.
- **Studio status boundary:** read-only PR fetch and token-free board rendering are isolated from the issue-write job. The latter checks a bounded public board, reconstructs Markdown without checking out or executing renderer code, and updates only the existing Studio status issue #589 after an identity check. Closed/missing/changed issue identity or invalid board data fails closed; the identity check is not an atomic lock against manual edits.
- **Caller permissions match:** Any `workflow_call` permission change must satisfy `.github/scripts/called-permissions.test.sh`.
- **`.github/CODEOWNERS` is the one list of protected paths** (`#! rails` marks the agent-rail paths); the edit hook reads it through `.github/scripts/codeowners.sh`. Never add a second list.
- **Dependabot auto-merge:** The Auto-merge sweep also arms Dependabot's grouped minor/patch PRs (`dependabot/npm_and_yarn/workspace-deps-*`, `dependabot/github_actions/actions-*`; both groups are limited to minor and patch in `dependabot.yml`). It arms as the agent App, so the merge starts Release. Majors stay manual.
- **Fail-safe ruleset check:** Agent PR and the Auto-merge sweep arm auto-merge only while `.github/scripts/ruleset.sh ready` passes against the live `main` ruleset.

## Write Scope
- `.github/workflows/*.yml`, `.github/actions/*/action.yml`, `.github/scripts/*.{sh,test.sh}`, `.github/credentials.json` (names/dates only — never token values).

## Verification Gate
```sh
set -euo pipefail
for t in .github/scripts/*.test.sh; do bash "$t"; done
shellcheck .github/scripts/*.sh
```
