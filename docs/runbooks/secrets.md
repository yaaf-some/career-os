# Secrets and tokens

Every GitHub secret lives in a `main`-only environment (`production` for deploy, `agent-pr` for `AGENT_APP_PR_KEY`), never as a repository secret and never on PR branches (`ADR-046`). CI fails a job that reads any GitHub secret besides `GITHUB_TOKEN` outside `production` or `agent-pr` (`.github/scripts/secret-envs.py`). None are committed to git, `cloudflare.config.ts`, or logs; `gitleaks` runs on every PR.

| Secret | Scope | Lives in | Rotate |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` (`career-os-deploy`) | Deploys `career-os`, migrates D1, reads Access apps/service tokens | GitHub env `production`, `main` only; set on Deploy's Cloudflare steps, not on install, test or build | yearly; set an expiry |
| `CF_ACCOUNT_ID` | Cloudflare account identifier | GitHub env `production`, `main` only | never |
| `ALLOWED_EMAIL` | The owner's sign-in address(es): either one email or a JSON array of up to two (`["a@example.com","b@example.com"]`, ADR-045), uploaded by Deploy to `career-os` | GitHub env `production`, `main` only | on identity change |
| `HEALTH_CHECK_CLIENT_ID` / `HEALTH_CHECK_CLIENT_SECRET` | `career-os-deploy-token` for Deploy's pre-promotion `/healthz` check | GitHub env `production`, `main` only | yearly |
| `AGENT_APP_PR_KEY` | `career-os-agent` GitHub App: opens PRs in this repository (ADR-030) | GitHub env `agent-pr`, `main` only (+ password manager) | yearly; recorded in `.github/credentials.json` |
| `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` (optional) | Adzuna job feed | Worker secret on `career-os` only (set by you in Cloudflare) | when Adzuna asks |
| `USAJOBS_API_KEY` / `USAJOBS_EMAIL` (optional) | USAJOBS job feed; email is personal data, so it lives only here | Worker secret on `career-os` only | when USAJOBS asks |
| `CF_ANALYTICS_TOKEN` (optional) | Token `career-os-app-read`, read only: free-plan meter ([free-plan.md](free-plan.md)) and daily key check | Worker secret on `career-os` only | yearly; set an expiry |

The main Worker's auth config (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ALLOWED_EMAIL`, `SERVICE_CLIENTS`, `CF_ACCOUNT_ID`, and `ACCESS_AUD_RELEASE` and `ACCESS_AUD_STEPUP` when their Access apps exist) is **set by the Deploy workflow** from Cloudflare's API and the `production` environment secrets. `ACCESS_AUD_STEPUP` is the audience of the passkey re-check's Access app, `career-os-step-up` (ADR-029); left unset, the Worker marks no request as re-checked.

## The app's own keys: set on the Worker, never in GitHub

The feed keys and `CF_ANALYTICS_TOKEN` are Worker secrets that only Cloudflare holds (ADR-046 decision 4); GitHub does not hold them and Deploy never sends them. Deploy uploads each new version with only its auth config, and Cloudflare keeps every secret left out of that upload from the previous version. Deploy also proves it each release: it compares the secret names of the version before and after the upload and refuses to promote one that lost any.

To set or replace a key, either:

- **Dashboard:** Workers & Pages → `career-os` → Settings → Variables and Secrets → Add (type Secret), or edit the existing one.
- **`cf`, from your own terminal:** `read -rs v && pnpm exec cf workers secrets update ADZUNA_APP_KEY --worker career-os --type secret_text --text "$v"; unset v` (run in `apps/web`; `read -rs` keeps the value off the screen and out of your shell history).

Either way the Worker is then marked as last changed outside a release, and `cf workers versions create` refuses to upload the next version from CI. The next release sees that and goes live with `cf deploy --force` instead, without the check at its release address; the smoke test and rollback still run, and the release after it is back on the normal path ([deploy.md](deploy.md)).

To turn a feed or the meter off, delete the secret the same way.

## Service tokens (the widget, the Claude operator and Deploy's health check)
Three Access service tokens let a caller in without a login: `career-os-widget` (the home-screen widget; it may only `GET /api/today`) and `career-os-operator` (a Claude cloud session; it reads `/api/*` and may write only the routes `roleAllows` in `apps/worker/src/access.ts` lists). `career-os-deploy-token` lets Deploy's smoke test sign in and read `/healthz` only (role `health`), to see the new version answer with its commit.

`.github/scripts/service-clients.sh` resolves `career-os-widget` and `career-os-operator` client IDs dynamically by name from Cloudflare during Deploy runs, so no service-token list is stored in GitHub. Only `career-os-deploy-token`'s client ID and secret live in GitHub environment `production` (`HEALTH_CHECK_CLIENT_ID` and `HEALTH_CHECK_CLIENT_SECRET`).

The check runs from a GitHub runner, and Cloudflare's Bot Fight Mode (Free plan) challenges runner traffic before Access sees it: the response is a 403 with `cf-mitigated: challenge`, Access logs nothing, and the token never gets a "last seen" date. Bot Fight Mode cannot be skipped for one client (only Super Bot Fight Mode, on Pro, takes exceptions), and it stays on. Deploy names this case in its warning instead of blaming the token (found 2026-12-11). So the signed-in check now runs before promotion, at the new version's own release address on `workers.dev`; an Access app there (`career-os-release`) lets in `career-os-deploy-token` only (ADR-035).

1. Create the token, writing the answer to a private file: `umask 077; cf zero-trust access service-tokens create --name career-os-widget --duration 8760h > ~/.career-os-tokens/widget.json`. Do not print the file.
2. Add the token to the matching Access non-identity policy in Cloudflare Zero Trust and run Deploy (`service-clients.sh` maps client IDs automatically).
3. Copy the client ID and secret from the file into where they are used (the widget script, the cloud environment's network secret for the operator, or GitHub environment `production` for `career-os-deploy-token`), then delete the file.

**Rotate:** `cf zero-trust access service-tokens refresh <id>` issues a new secret under the same ID; put it where it is used. **Revoke:** delete the token in Cloudflare; Access refuses it at once.

The operator token is the one an agent holds, so keep it short: refresh it with a 60-day duration (`--duration 1440h`) rather than a year. The daily check reports it while it lasts longer.

## Rotating a long-lived token
To rotate `career-os-deploy` or `career-os-app-read`, create a new **account** token with the same scopes **and an expiry date** (one year at most) named as in `.github/credentials.json` → update the GitHub `production` secret or Worker secret on `career-os` → delete the old token → update `.github/credentials.json`.

## The inventory and the daily key check
`.github/credentials.json` lists every credential: what it opens, where it lives, when it expires and what a leak costs. Names and dates only; this repository is public.

The Worker checks it every day on its daily Cron, and once more on the first scheduled run after each release (ADR-046 decisions 6 to 8; `apps/worker/src/credentials/`). With the read-only key `CF_ANALYTICS_TOKEN` it lists the account's API tokens and the Access service tokens, and reads the last day of the account's audit log. It writes one plain line for each thing that needs you:

- a key that expires within 14 days, has expired, has no expiry, lasts longer than its limit, is missing from Cloudflare, or whose date disagrees with the inventory;
- an API token, account member, Access policy, application or service token created, changed or deleted in the last day by anyone other than `career-os-deploy`.

The lines show in the Port's Ice house (lit while there are any), in `GET /api/today` and on the widget. Keys that Cloudflare can't list (the GitHub App key) are checked against the date you record. Only the count of lines is logged; no ID, email or key value is kept or logged.

**Preconditions:** the token `career-os-app-read` has, all read only: Account Analytics Read, Account API Tokens Read, Access: Service Tokens Read, and Audit Logs Read.
**Verify:** after a release, open the Ice house: it says when the check last ran, and lists any lines. A check that stopped running says so after two days.
**Rollback:** delete `CF_ANALYTICS_TOKEN` from the Worker; the check then shows one line saying it cannot run, and the meter turns off. Nothing in Cloudflare changes.

## If a token leaks
Revoke it in the Cloudflare dashboard first, then rotate. If `CLOUDFLARE_API_TOKEN` in `production` leaks, revoke `career-os-deploy` immediately and replace the secret.

The agent App key is GitHub's, not Cloudflare's: delete it on the App's page (Developer settings → GitHub Apps → the App → Private keys), generate a new one, and replace `AGENT_APP_PR_KEY` in the `agent-pr` environment. A leaked key can open pull requests in this repository and nothing more. Rotate it the same way each year, and set the new date in `.github/credentials.json`.
