# CI/CD & Change Control (`.github/`)

**Architect Gate:** If the owner asks to audit, modernize, or improve backend, Cloudflare, CI/CD, or agentic workflows without an `# Architecture Brief:` or explicit technical spec, stop before editing, run `.agents/skills/career-os-architect/SKILL.md`, and get sign-off first. Bypass automatically for isolated bug fixes, routine bumps, prompts with `# Architecture Brief:`, or when the owner says "skip grill" / "just build it".

## Job
Automated verification (`CI Gate`), review by CODEOWNERS only, enforced by the `main` ruleset (`ADR-041`), Agent App PR + instant auto-merge, runtime-scoped release, and production Deploy.

## Read Scope
- `docs/runbooks/change-control.md` & `docs/runbooks/cloud-sessions.md`
- `docs/adr/ADR-030`–`046` (App identity, gates, `main`-only secrets)

## Invariants
- **Strict fail-closed gates:** Every workflow change touches `.github/`, so it is owner-reviewed (`CODEOWNERS`); everything not listed there auto-merges on `CI Gate`. Pipe steps must use `set -euo pipefail`; actions are SHA-pinned; `zizmor` and `gitleaks` must pass.
- **No secret leakage on PRs:** Branches never receive write tokens. Only `production` (`CLOUDFLARE_API_TOKEN`, `CF_ACCOUNT_ID`, `ALLOWED_EMAIL`, `HEALTH_CHECK_CLIENT_*`) and `agent-pr` (`AGENT_APP_PR_KEY`) hold secrets, and both admit branch `main` only (`ADR-046`). `.github/scripts/secret-envs.py check` fails CI otherwise.
- **Caller permissions match:** Any `workflow_call` permission change must satisfy `.github/scripts/called-permissions.test.sh`.
- **`.github/CODEOWNERS` is the one list of protected paths** (`#! rails` marks the agent-rail paths); the edit hook reads it through `.github/scripts/codeowners.sh`. Never add a second list.
- **Fail-safe ruleset check:** Agent PR and the Auto-merge sweep arm auto-merge only while `.github/scripts/ruleset.sh ready` passes against the live `main` ruleset.

## Write Scope
- `.github/workflows/*.yml`, `.github/actions/*/action.yml`, `.github/scripts/*.{sh,test.sh}`, `.github/credentials.json` (names/dates only — never token values).

## Verification Gate
```sh
set -euo pipefail
for t in .github/scripts/*.test.sh; do bash "$t"; done
shellcheck .github/scripts/*.sh
```
