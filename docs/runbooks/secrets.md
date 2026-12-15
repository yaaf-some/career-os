# Secrets and tokens

GitHub holds **zero** Cloudflare, R2, email, or OpenTofu secrets (`ADR-047`). Only `AGENT_APP_PR_KEY` lives in GitHub (environment `agent-pr`, `main`-only). All Cloudflare CI/CD jobs (`infra-plan`, `infra-apply`, `production`) exchange a signed GitHub OIDC JWT from `refs/heads/main` with `apps/sts` (`career-os-sts`) for 15-minute, role-scoped Cloudflare API tokens, temporary R2 credentials, and encrypted state passphrases.

CI fails a job that reads any GitHub secret besides `GITHUB_TOKEN` outside `agent-pr` (`.github/scripts/secret-envs.py`), and weekly Ruleset conformance fails if `infra-plan`, `infra-apply`, `production`, or `agent-pr` admits any branch other than `main`. None are in the repo, `cloudflare.config.ts`, tfvars, or logs. `gitleaks` runs on every PR; if it fires, treat the value as leaked and rotate it first.

| Secret | Scope | Lives in | Rotate |
|---|---|---|---|
| `CF_MASTER_TOKEN` (`career-os-sts-master`) | Mints 15-minute CI tokens + R2 temp creds (plus single-zone permissions required by Cloudflare's token-creation rule) | Worker secret on `career-os-sts` | yearly; set an expiry |
| `R2_PARENT_ACCESS_KEY_ID` | Access Key ID of R2 token scoped to `career-os-tfstate` (Object Read & Write); used to vend 15-minute R2 temp creds | Worker secret on `career-os-sts` | yearly; set an expiry |
| `TOFU_STATE_PASSPHRASE` | Decrypts OpenTofu state and saved plans (served to `infra-plan` / `infra-apply` via OIDC only) | Worker secret on `career-os-sts` (+ password manager) | only with a state re-key |
| `ALLOWED_EMAIL` | The owner identity (served to `infra-*` and `deploy` via OIDC; becomes Worker secret on `career-os`) | Worker secret on `career-os-sts` | on identity change |
| `HEALTH_CHECK_CLIENT_ID` / `HEALTH_CHECK_CLIENT_SECRET` | `career-os-deploy-token` for Deploy's pre-promotion `/healthz` check (served to `deploy` via OIDC only) | Worker secrets on `career-os-sts` | yearly |
| `CF_ACCOUNT_ID`, `CF_ZONE_ID` | Account and zone identifiers | Worker secrets on `career-os-sts` | never |
| `AGENT_APP_PR_KEY` | `career-os-agent` GitHub App: opens PRs in this repository (ADR-030) | GitHub env `agent-pr`, `main` only (+ password manager) | yearly; recorded in `.github/credentials.json` |
| `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` (optional) | Adzuna job feed | Worker secret on `career-os` only (set by you in Cloudflare) | when Adzuna asks |
| `USAJOBS_API_KEY` / `USAJOBS_EMAIL` (optional) | USAJOBS job feed; email is personal data, so it lives only here | Worker secret on `career-os` only | when USAJOBS asks |
| `CF_ANALYTICS_TOKEN` (optional) | Token `career-os-app-read`, read only: free-plan meter ([free-plan.md](free-plan.md)) and daily key check | Worker secret on `career-os` only | yearly; set an expiry |

The main Worker's auth config (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ALLOWED_EMAIL`, `SERVICE_CLIENTS`, `CF_ACCOUNT_ID`) is **set by the Deploy workflow** from Cloudflare's API and the OIDC exchange with `career-os-sts`.

## Setting up the OIDC broker (`career-os-sts`, owner, once)

1. **Create `career-os-sts-master` (Account API Token, 1-year expiry):**
   - Account permissions: `Account API Tokens: Edit`, `Workers R2 Storage: Edit` (for R2 temp credentials).
   - Zone permissions (scoped to your single zone — Cloudflare requires the creator token to hold single-zone permissions it delegates into child tokens): `Zone: Read`, `Zone Settings: Edit`, `DNS: Edit`, `Zone WAF: Edit`, `Workers Routes: Edit`.
2. **Create/verify the R2 parent token (`career-os-tfstate`):**
   - Create an R2 API token with `Object Read & Write` scoped to `career-os-tfstate` only; note its Access Key ID for `R2_PARENT_ACCESS_KEY_ID` (with a 1-year expiry if supported, and record the rotation date in `.github/credentials.json`).
3. **Deploy `apps/sts` once from your own terminal and set its Worker secrets:**
   ```sh
   cd apps/sts
   pnpm build && pnpm exec cf deploy --prebuilt
   for name in CF_MASTER_TOKEN CF_ACCOUNT_ID CF_ZONE_ID R2_PARENT_ACCESS_KEY_ID TOFU_STATE_PASSPHRASE ALLOWED_EMAIL HEALTH_CHECK_CLIENT_ID HEALTH_CHECK_CLIENT_SECRET; do
     read -rs v && pnpm exec cf workers secrets update "$name" --worker career-os-sts --type secret_text --text "$v"; unset v
   done
   pnpm exec cf workers triggers deploy --prebuilt
   ```
4. **Configure GitHub:**
   - Set repository variable `STS_URL` to `https://career-os-sts.<your-subdomain>.workers.dev`.
   - Ensure `infra-plan`, `infra-apply`, `production`, and `agent-pr` admit branch `main` only.
   - Add yourself as required reviewer on the `infra-apply` environment (`infra.yml` fails closed without one).
   - Delete the old `rulesets-apply` environment and delete all old Cloudflare/R2/email/passphrase/health/service-token secrets from GitHub repository secrets and from `infra-plan`, `infra-apply`, and `production`.
5. **Run Drift and Conformance once from Actions** to verify OIDC token minting, R2 temp credentials, encrypted state decryption, and immediate token revocation.

## The app's own keys: set on the Worker, never in GitHub

The feed keys and `CF_ANALYTICS_TOKEN` are Worker secrets that only Cloudflare holds (ADR-046 decision 4); GitHub does not hold them and Deploy never sends them. Deploy uploads each new version with only its auth config, and Cloudflare keeps every secret left out of that upload from the previous version. Deploy also proves it each release: it compares the secret names of the version before and after the upload and refuses to promote one that lost any.

To set or replace a key, either:

- **Dashboard:** Workers & Pages → `career-os` → Settings → Variables and Secrets → Add (type Secret), or edit the existing one.
- **`cf`, from your own terminal:** `read -rs v && pnpm exec cf workers secrets update ADZUNA_APP_KEY --worker career-os --type secret_text --text "$v"; unset v` (run in `apps/web`; `read -rs` keeps the value off the screen and out of your shell history).

Either way the Worker is then marked as last changed outside a release, and `cf workers versions create` refuses to upload the next version from CI. The next release sees that and goes live with `cf deploy --force` instead, without the check at its release address; the smoke test and rollback still run, and the release after it is back on the normal path ([deploy.md](deploy.md)).

To turn a feed or the meter off, delete the secret the same way.

## Service tokens (the widget, the Claude operator and Deploy's health check)
Three Access service tokens let a caller in without a login: `career-os-widget` (the home-screen widget; it may only `GET /api/today`) and `career-os-operator` (a Claude cloud session; it reads `/api/*` and may write only the routes `roleAllows` in `apps/worker/src/access.ts` lists). `career-os-deploy-token` lets Deploy's smoke test sign in and read `/healthz` only (role `health`), to see the new version answer with its commit.

`infra/scripts/lookups.sh` and `.github/scripts/service-clients.sh` resolve their IDs and client IDs dynamically by name from Cloudflare during Infra and Deploy runs, so no service-token list is stored in GitHub. Only `career-os-deploy-token`'s client ID and secret live as Worker secrets on `career-os-sts` (`HEALTH_CHECK_CLIENT_ID` and `HEALTH_CHECK_CLIENT_SECRET`).

The check runs from a GitHub runner, and Cloudflare's Bot Fight Mode (Free plan) challenges runner traffic before Access sees it: the response is a 403 with `cf-mitigated: challenge`, Access logs nothing, and the token never gets a "last seen" date. Bot Fight Mode cannot be skipped for one client (only Super Bot Fight Mode, on Pro, takes exceptions), and it stays on. Deploy names this case in its warning instead of blaming the token (found 2026-12-11). So the signed-in check now runs before promotion, at the new version's own release address on `workers.dev` (and `career-os-sts` runs on `workers.dev` for the same reason); an Access app there (`career-os-release`) lets in `career-os-deploy-token` only (ADR-035).

They are made outside OpenTofu, so their client secrets never enter state, a plan, a log or an agent's session:

1. Create the token, writing the answer to a private file: `umask 077; cf zero-trust access service-tokens create --name career-os-widget --duration 8760h > ~/.career-os-tokens/widget.json`. Do not print the file.
2. Run a release (Infra resolves token IDs in `lookups.sh`; Deploy maps client IDs in `service-clients.sh`).
3. Copy the client ID and secret from the file into where they are used (the widget script, the cloud environment's network secret for the operator, or `career-os-sts` for `career-os-deploy-token`), then delete the file.

**Rotate:** `cf zero-trust access service-tokens refresh <id>` issues a new secret under the same ID (no infra change); put it where it is used. **Revoke:** delete the token in Cloudflare; Access refuses it at once.

The operator token is the one an agent holds, so keep it short: refresh it with a 60-day duration (`--duration 1440h`) rather than a year. The daily check reports it while it lasts longer.

## Rotating a long-lived token
Ephemeral CI tokens expire in 15 minutes and never need rotation. To rotate `career-os-sts-master` or `career-os-app-read`, create a new **account** token with the same scopes **and an expiry date** (one year at most) named as in `.github/credentials.json` → update the Worker secret on `career-os-sts` or `career-os` → delete the old token → update `.github/credentials.json`.

## The inventory and the daily key check
`.github/credentials.json` lists every credential: what it opens, where it lives, who uses it, when it expires and what a leak costs. Names and dates only; this repository is public.

The Worker checks it every day on its daily Cron, and once more on the first scheduled run after each release (ADR-046 decisions 6 to 8; `apps/worker/src/credentials/`). With the read-only key `CF_ANALYTICS_TOKEN` it lists the account's API tokens and the Access service tokens, and reads the last day of the account's audit log. It writes one plain line for each thing that needs you:

- a key that expires within 14 days, has expired, has no expiry, lasts longer than its limit, is missing from Cloudflare, or whose date disagrees with the inventory;
- an API token, account member, Access policy, application or service token created, changed or deleted in the last day by anyone other than the expected STS apply/deploy tokens (or `career-os-sts-master` creating/deleting ephemeral API tokens).

The lines show in the Port's Ice house (lit while there are any), in `GET /api/today` and on the widget. Keys that Cloudflare can't list (the R2 parent key, the state passphrase, the GitHub App key) are checked against the date you record. Only the count of lines is logged; no ID, email or key value is kept or logged.

**Preconditions:** the token `career-os-app-read` has, all read only: Account Analytics Read, Account API Tokens Read, Access: Service Tokens Read, and Audit Logs Read.
**Verify:** after a release, open the Ice house: it says when the check last ran, and lists any lines. A check that stopped running says so after two days.
**Rollback:** delete `CF_ANALYTICS_TOKEN` from the Worker; the check then shows one line saying it cannot run, and the meter turns off. Nothing in Cloudflare changes.

## If a token leaks
Revoke it in the Cloudflare dashboard first, then rotate. Because GitHub holds no Cloudflare or R2 secrets, a GitHub secret leak cannot expose Cloudflare credentials. If `CF_MASTER_TOKEN` leaks, revoke `career-os-sts-master` immediately and replace it on `career-os-sts`.

The agent App key is GitHub's, not Cloudflare's: delete it on the App's page (Developer settings → GitHub Apps → the App → Private keys), generate a new one, and replace `AGENT_APP_PR_KEY` in the `agent-pr` environment. A leaked key can open pull requests in this repository and nothing more. Rotate it the same way each year, and set the new date in `.github/credentials.json`.
