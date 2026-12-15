# OIDC Broker Worker (`apps/sts/`)

## Job
Stateless Security Token Service (`career-os-sts`) running on Cloudflare Workers (`workers.dev`) that exchanges signed GitHub Actions OIDC JWTs from `refs/heads/main` for short-lived (15-minute), role-scoped Cloudflare API tokens, temporary R2 credentials, and deployment configuration secrets (`TOFU_STATE_PASSPHRASE`, `ALLOWED_EMAIL`, `HEALTH_CHECK_CLIENT_*`).

## Read Scope
- `docs/adr/ADR-047-oidc-broker-and-keyless-ci.md`
- `docs/runbooks/secrets.md`
- `docs/trust.md`

## Invariants
- **Fail closed:** Missing `GITHUB_REPO`, `STS_AUDIENCE`, `CF_MASTER_TOKEN`, `CF_ACCOUNT_ID`, `CF_ZONE_ID`, or role-required secrets return `503`.
- **Main-only OIDC claims:** `verifyGithubOidc` verifies RS256 signatures against GitHub's JWKS and enforces `repository`, `ref === 'refs/heads/main'`, `ref_type === 'branch'`, `environment`, and `job_workflow_ref`.
- **Least-privilege roles:** `infra-plan`, `infra-apply`, and `deploy` each receive only the permission groups and secrets their job needs; `deploy` never receives `TOFU_STATE_PASSPHRASE` or R2 credentials, and `infra-*` never receive `HEALTH_CHECK_CLIENT_*`.
- **Prefix-guarded revocation:** `POST /revoke` and the daily cleanup Cron only delete tokens named `career-os-sts-*`.
- **Owner-reviewed:** Every file under `apps/sts/` is listed in `.github/CODEOWNERS`.

## Write Scope
- `src/*.ts`, `test/*.test.ts`, `cloudflare.config.ts`, `package.json`.

## Verification Gate
```sh
pnpm lint
pnpm --filter @career-os/sts typecheck
pnpm --filter @career-os/sts test
pnpm --filter @career-os/sts build
pnpm --filter @career-os/sts build:check
```
