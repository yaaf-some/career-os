# ADR-037: Secretless Cloudflare Runtime (Secrets Store) & Ephemeral OIDC STS CI Auth

- **Status:** superseded 2026-12-15 by ADR-046 (never built). Accepted 2026-12-11 as the Wave 5 specification.
- **Amends:** `docs/runbooks/secrets.md`, `apps/worker/src/env.ts`, `.github/workflows/{infra,deploy,drift,conformance,credentials}.yml`.

## Context

Today Career OS stores three permanent Cloudflare API tokens (`expires: null`), repo-scoped R2 state credentials (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`), `TOFU_STATE_PASSPHRASE`, and 10+ Worker runtime secrets (`ALLOWED_EMAIL`, `ACCESS_SERVICE_CLIENTS`, feed keys, analytics token) in GitHub Secrets. On every deploy, `deploy.yml` assembles `${RUNNER_TEMP}/worker-secrets.json` and pushes it via `wrangler versions upload --secrets-file`.

Furthermore, on 2026-12-05 HashiCorp suffered supply-chain incident `HCSEC-2026-64`, where compromised GitHub automation accounts pushed malicious branches/workflows to scrape static secrets out of CI jobs. In our current `infra.yml`, same-repo `pull_request` events run inside `infra-plan`, placing the read-only Cloudflare token, repository R2 keys, `TOFU_STATE_PASSPHRASE`, and `ALLOWED_EMAIL` inside a PR-triggered runner.

## Options Evaluated (Free Tier, $0/mo)

| Option | Free Tier Fit | Eliminates static CF/R2 secrets in GitHub? | Notes |
|---|---|---|---|
| **A. Cloudflare Secrets Store + Ephemeral OIDC STS Worker (Recommended)** | **$0/mo** (100 write-only secrets/account; 100k req/day) | **Yes — 0 static CF/R2/runtime secrets in GitHub** | Write-only store cannot be read back via API/dashboard; tiny `apps/sts` Worker uses `jose` |
| **B. Infisical Cloud + OIDC** | Caps at **5 total identities** | Partial (Infisical still holds master CF tokens) | Third-party SaaS holds long-lived CF keys |
| **C. GCP Secret Manager + WIF** | Caps at **6 active secret versions** | Partial (still holds static CF tokens in GCP) | Too small for 15+ secrets; cross-cloud sprawl |
| **D. Self-hosted OpenBao** | Software free; hosting is **not $0** | Yes (custom script) | Breaks $0 serverless Cloudflare architecture; adds VM/CVE ops |

## Decision

1. **Worker runtime secrets move to Cloudflare Secrets Store (Layer A):**
   - Provision one account-level `cloudflare_secrets_store` (`infra/`) holding `ALLOWED_EMAIL`, `ACCESS_SERVICE_CLIENTS`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ACCESS_AUD_RELEASE`, `ADZUNA_*`, `USAJOBS_*`, and `CF_ANALYTICS_TOKEN`.
   - Bind them directly in `apps/worker/wrangler.jsonc` via `secrets_store_secrets` and read via a thin `getSecret(env, key)` portability helper in `apps/worker/src/env.ts` (`await binding.get()`, falling back to plain string in Node unit tests).
   - Remove `worker-secrets.json` generation from `deploy.yml`.

2. **CI/CD authentication moves to an Ephemeral OIDC STS Worker (`apps/sts`, Layer B):**
   - Deploy a minimal Worker (`career-os-sts`) holding only two write-only Secrets Store master secrets (an Account-Token-Creator API key and R2 parent key) plus `TOFU_STATE_PASSPHRASE`.
   - GitHub Actions jobs request a signed GitHub OIDC JWT (`permissions: id-token: write`, `aud: sts.<zone>`) and exchange it with `apps/sts`.
   - `apps/sts` verifies the RS256 JWT against GitHub's JWKS (`jose`) and enforces strict claim-to-role policies (`repository`, `ref`, `environment`, `job_workflow_ref`):
     - `infra-plan` / `drift` / `conformance`: 10-minute read-only CF API token + 10-minute `object-read-only` R2 temporary credentials (`tofu plan -lock=false` on PRs).
     - `infra-apply`: requires `ref == refs/heads/main`, `environment == infra-apply`, and `job_workflow_ref` on `@refs/heads/main`. Mints a 15-minute infra-write CF token + 15-minute `object-read-write` R2 temp credentials + unwrapped state passphrase.
     - `deploy`: requires `ref == refs/heads/main`, `environment == production`, and `job_workflow_ref` on `@refs/heads/main`. Mints a 15-minute Workers + D1 + Access-read token.
   - CI jobs revoke minted CF tokens (`DELETE /accounts/{id}/tokens/{id}`) in `if: always()`, backed by a daily cleanup Cron inside `apps/sts` so active tokens stay far below the 500-token account limit.

3. **Close `HCSEC-2026-64` PR-tampering exposure:**
   - PR checks (`ci.yml`) run `tofu fmt` and `tofu validate` with zero secrets.
   - Live PR `tofu plan` runs via a `main`-pinned workflow that inspects PR diffs without executing PR-modified workflow YAML or unapproved providers.

4. **Cloud agent sessions (Layer C):**
   - Keep Claude Network Secrets proxy injection for `career-os-operator` (`CF-Access-Client-Id` / `Secret`) and enforce a 60-day TTL (`credentials.json`). Agents continue holding zero deploy or infra tokens.

## Consequences

- (+) Static Cloudflare API tokens in GitHub drop from 3 to **0**; R2 keys drop from 2 to **0**; Worker runtime secrets in GitHub drop from 10+ to **0**.
- (+) Compromised PR branches cannot read runtime secrets, state passphrases, or long-lived CF keys.
- (−) Adds a small, critical Worker (`apps/sts`, a CODEOWNERS path); Secrets Store is in open beta (100 secrets/account free).
- (−) Requires one-time owner bootstrap in Wave 5 to populate Secrets Store and delete legacy GitHub secrets.
