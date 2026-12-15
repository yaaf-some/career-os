# ADR-047: Single-Broker OIDC CI/CD, encrypted state, and rules set by hand

- **Status:** superseded 2026-12-15 (OpenTofu `infra/` and `apps/sts` retired; Deploy uses `career-os-deploy` in `main`-only `production` environment).
- **Amends:** ADR-046 decisions 2, 3, 5, and 7 (GitHub holds no Cloudflare, R2, email, or OpenTofu secrets; `infra-apply`'s required reviewer gates the apply job; audit-log watcher recognizes ephemeral STS tokens). ADR-041 decision 2 (the ruleset and repository settings are no longer applied by a workflow).
- **Revisits:** ADR-037 (reconsidering the OIDC broker Worker without Secrets Store beta).

## Context

After ADR-046, CI still relied on static long-lived secrets stored across GitHub environments: three Cloudflare API tokens (`career-os-plan`, `career-os-apply`, `career-os-deploy`), R2 state keys, `TOFU_STATE_PASSPHRASE`, `CF_ACCOUNT_ID`, `CF_ZONE_ID`, `ALLOWED_EMAIL`, `ACCESS_SERVICE_TOKEN_IDS`, `ACCESS_SERVICE_CLIENTS`, `HEALTH_CHECK_CLIENT_ID`/`SECRET`, and `RULESETS_APP_KEY`.

A purely secret-trimming approach ("Design A") was evaluated and rejected for three reasons:
1. Deriving R2 S3 keys by hashing an API token couples the OpenTofu state backend to undocumented token-hashing mechanics.
2. Dropping client-side state encryption exposes architectural blueprints, internal IDs, and owner email in R2 state.
3. Holding multiple static 1-year tokens in GitHub still leaves static credentials inside a third-party CI provider.

## Decision

1. **Single-Broker OIDC Worker (`apps/sts`, `career-os-sts`).**
   - A small TypeScript Worker (`career-os-sts`, on `workers.dev` so GitHub Actions runners bypass Free-plan Bot Fight Mode) holds the master Cloudflare token (`CF_MASTER_TOKEN`), `CF_ACCOUNT_ID`, `CF_ZONE_ID`, `R2_PARENT_ACCESS_KEY_ID`, `TOFU_STATE_PASSPHRASE`, `ALLOWED_EMAIL`, and `HEALTH_CHECK_CLIENT_ID`/`SECRET` as Cloudflare Worker secrets.
   - GitHub Actions jobs in `infra-plan`, `infra-apply`, and `production` request a signed GitHub OIDC JWT (`id-token: write`) and exchange it at `career-os-sts` (`POST /token`).
   - `career-os-sts` verifies the RS256 JWT against GitHub's JWKS (`jose`), enforces `repository`, `ref === 'refs/heads/main'`, `ref_type === 'branch'`, `environment`, and `job_workflow_ref`, and mints:
     - A 15-minute, role-scoped Cloudflare Account API token (`career-os-sts-<role>-<run_id>-*`) via `POST /accounts/{id}/tokens`.
     - 15-minute R2 temporary access credentials (`POST /accounts/{id}/r2/temp-access-credentials`) scoped strictly to `career-os-tfstate` (`object-read-write` for `infra.yml`, `object-read-only` for `drift.yml`, none for `conformance.yml` and `deploy.yml`).
     - Role-isolated runtime secrets: `TOFU_STATE_PASSPHRASE` only for `infra-plan`/`infra-apply`, `HEALTH_CHECK_CLIENT_*` only for `deploy`, and `ALLOWED_EMAIL` (never committed to this public repository, `AGENTS.md` Rule 1).
   - Every job calls `POST /revoke` (`if: always()`), which refuses to delete any token without the `career-os-sts-` prefix, backed by a daily cleanup Cron (`0 6 * * *`) inside `apps/sts`.

2. **Keep OpenTofu state and plan encryption ON.**
   - `TF_ENCRYPTION` (client-side AES-GCM) stays `enforced = true`, built dynamically in CI from the passphrase returned by `career-os-sts`.
   - `infra.yml` keeps the encrypted `plan.bin` in the private R2 bucket (`plans/pending.bin`, SHA-256 verified, deleted after apply) rather than a GitHub Actions workflow artifact (which anyone can download from a public repository).

3. **Zero Cloudflare/R2/ToFu secrets in GitHub.**
   - `infra-plan`, `infra-apply`, and `production` hold zero GitHub secrets. Only `agent-pr` holds `AGENT_APP_PR_KEY`. `.github/scripts/secret-envs.py` fails CI if any other job reads a secret besides `GITHUB_TOKEN`.
   - `infra/scripts/lookups.sh` resolves `career-os-widget`, `career-os-operator`, and `career-os-deploy-token` IDs from Cloudflare by name, eliminating `ACCESS_SERVICE_TOKEN_IDS`; `deploy.yml` resolves `SERVICE_CLIENTS` via `.github/scripts/service-clients.sh`, eliminating `ACCESS_SERVICE_CLIENTS`.

4. **Approve infra apply via `infra-apply` required reviewer.**
   - The separate `production-approval` job for infra is removed. `infra.yml`'s `apply` job runs only when the plan changes something, fails closed if `infra-apply` lacks a required reviewer, and waits for the owner before running `cf-sts`.

5. **No Rulesets workflow.**
   - `rulesets.yml` and `rulesets-apply` are deleted. `.github/rulesets/main.json` and `.github/repo-settings.json` stay as the code record; the owner applies rules in Settings and `ruleset-conformance.yml` verifies them weekly.

6. **Audit-log check recognizes STS actors.**
   - `apps/worker/src/credentials/` tracks `career-os-sts-master` (and `R2_PARENT_ACCESS_KEY_ID`) in `.github/credentials.json`, expects `career-os-sts-infra-apply-*` and `career-os-sts-deploy-*` for infra/deploy changes, and allows `career-os-sts-master` only for creating/deleting API tokens.

## Consequences

- (+) Zero static Cloudflare, R2, email, or state-encryption secrets in GitHub.
- (+) Ephemeral 15-minute CI tokens require no rotation and tie every Cloudflare audit log entry to a specific GitHub run ID.
- (+) State and saved plans remain encrypted client-side in R2 and are never exposed as public workflow artifacts.
- (−) Introduces `apps/sts` (a CODEOWNERS trust boundary) and requires one-time owner bootstrap of `career-os-sts` secrets and the `STS_URL` repository variable.
- (−) `CF_MASTER_TOKEN` lives in Cloudflare as a Worker secret on `career-os-sts` (and per Cloudflare's single-zone token creation rule, must also hold the zone permissions it delegates).
