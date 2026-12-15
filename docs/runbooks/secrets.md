# Secrets and tokens

> **Still changing (ADR-046):** every key gets an expiry of one year or less, and the weekly check below is replaced by a daily one on Today (#475).

All CI secrets live in GitHub **environment** secrets, in environments that admit branch `main` only, so no other branch, pull request or agent session can read them (ADR-046); the rest live in Cloudflare. There are no repository secrets once the one-time move below is done. CI fails a job that reads a secret outside `infra-plan`, `infra-apply`, `production`, `agent-pr` or `rulesets-apply` (`.github/scripts/secret-envs.py`), and the weekly ruleset conformance run fails when one of those environments admits another branch. None are in the repo, `cloudflare.config.ts`, tfvars or logs. gitleaks runs on every PR; if it fires, treat the value as leaked and rotate it first.

| Secret | Scope | Lives in | Rotate |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` (read-only) | Plan | env `infra-plan` | quarterly |
| `CLOUDFLARE_API_TOKEN` (write) | Access, WAF, D1 | env `infra-apply` (main only; owner-approved plans only) | quarterly |
| `CLOUDFLARE_API_TOKEN` (deploy) | Workers, D1, routes, DNS, Access read | env `production` | quarterly |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | one bucket, object read/write | envs `infra-plan`, `infra-apply` | quarterly |
| `TOFU_STATE_PASSPHRASE` | decrypts state and plans | envs `infra-plan`, `infra-apply` (+ password manager) | only with a state re-key |
| `AGENT_APP_PR_KEY` | the `career-os-agent` GitHub App: opens PRs in this repository (ADR-030) | env `agent-pr`, `main` only (+ password manager) | yearly; GitHub App keys do not expire, so the inventory's date is the rotation date |
| `CF_ACCOUNT_ID`, `CF_ZONE_ID` | identifiers (masked) | envs `infra-plan`, `infra-apply`; `CF_ACCOUNT_ID` also `production` | never |
| `ALLOWED_EMAIL` | the owner identity | envs `infra-plan`, `infra-apply`, `production`; becomes a Worker secret on deploy | on identity change |
| `ACCESS_SERVICE_TOKEN_IDS` | IDs of the Access service tokens the app lets in, as a JSON list | envs `infra-plan`, `infra-apply`; becomes `TF_VAR_service_token_ids` | with the tokens |
| `ACCESS_SERVICE_CLIENTS` | their client IDs and roles, `{"<client id>": "widget" \| "operator"}` | env `production`; becomes the Worker secret `SERVICE_CLIENTS` on deploy | with the tokens |
| `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` (optional) | the Adzuna job feed | Worker secret only, set by you in Cloudflare (below); unset leaves the feed off | when Adzuna asks |
| `USAJOBS_API_KEY` / `USAJOBS_EMAIL` (optional) | the USAJOBS job feed; the email is personal data, so it lives only here | Worker secret only, set by you in Cloudflare (below); unset leaves the feed off | when USAJOBS asks |
| `CF_ANALYTICS_TOKEN` (optional) | Account Analytics Read only: the free-plan meter ([free-plan.md](free-plan.md)) | Worker secret only, set by you in Cloudflare (below); Deploy sets `CF_ACCOUNT_ID` beside it | yearly; set an expiry |

The Worker's own auth config (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ALLOWED_EMAIL`, `SERVICE_CLIENTS`) is **set by the Deploy workflow** from Cloudflare's API and the `production` environment's secrets. There is nothing to paste by hand.

## The app's own keys: set on the Worker, never in GitHub

The feed keys and `CF_ANALYTICS_TOKEN` are Worker secrets that only Cloudflare holds (ADR-046 decision 4); GitHub does not hold them and Deploy never sends them. Deploy uploads each new version with only its auth config, and Cloudflare keeps every secret left out of that upload from the previous version. Deploy also proves it each release: it compares the secret names of the version before and after the upload and refuses to promote one that lost any.

To set or replace a key, either:

- **Dashboard:** Workers & Pages → `career-os` → Settings → Variables and Secrets → Add (type Secret), or edit the existing one.
- **`cf`, from your own terminal:** `read -rs v && pnpm exec cf workers secrets update ADZUNA_APP_KEY --worker career-os --type secret_text --text "$v"; unset v` (run in `apps/web`; `read -rs` keeps the value off the screen and out of your shell history).

To turn a feed or the meter off, delete the secret the same way. When moving from the old setup, delete these keys from GitHub too (`gh secret delete <name>`, and with `--env production` if they were copied there).

## Moving the repository secrets into environments (owner, once)

The workflows already read every secret from the job's environment, and an environment secret wins over a repository secret of the same name, so nothing breaks while both exist. In your own terminal (`gh secret set` prompts for each value):

1. Limit `infra-plan` and `rulesets-apply` to branch `main` like the others (Settings → Environments → the environment → Deployment branches and tags → Selected branches → `main`).
2. Copy each secret into the environments the table names, for example `gh secret set R2_ACCESS_KEY_ID --env infra-plan` and again with `--env infra-apply`.
3. Run a release (or Drift by hand) and Deploy once to see them work.
4. Delete the repository secrets: `gh secret list` shows them; `gh secret delete <name>` each.
5. Run Ruleset conformance by hand: it fails while an environment that can hold secrets admits another branch.

## Service tokens (the widget, the Claude operator and Deploy's health check)
Three Access service tokens let a caller in without a login: `career-os-widget` (the home-screen widget; it may only `GET /api/today`) and `career-os-operator` (a Claude cloud session; it reads `/api/*` and may write only the routes `roleAllows` in `apps/worker/src/access.ts` lists). `career-os-deploy-token` lets Deploy's smoke test sign in and read `/healthz` only (role `health`), to see the new version answer with its commit. Each lasts one year.

The deploy token is set up differently, with no list to edit: create it in the dashboard (Zero Trust → Access controls → Service credentials → Service Tokens) under exactly that name, and save its client ID and secret as `HEALTH_CHECK_CLIENT_ID` and `HEALTH_CHECK_CLIENT_SECRET` in the GitHub environment `production`. Infra finds it by name and adds it to the service-token policy; Deploy maps its client ID to `health`. Without the two secrets, Deploy runs only the unauthenticated check and says so in a warning.

The check runs from a GitHub runner, and Cloudflare's Bot Fight Mode (Free plan) challenges runner traffic before Access sees it: the response is a 403 with `cf-mitigated: challenge`, Access logs nothing, and the token never gets a "last seen" date. Bot Fight Mode cannot be skipped for one client (only Super Bot Fight Mode, on Pro, takes exceptions), and it stays on. Deploy names this case in its warning instead of blaming the token (found 2026-12-11). So the signed-in check now runs before promotion, at the new version's own release address on `workers.dev`, where Bot Fight Mode does not apply; an Access app there (`career-os-release`) lets in this token only (ADR-035).

They are made outside OpenTofu, so their client secrets never enter state, a plan, a log or an agent's session:

1. Create the token, writing the answer to a private file: `umask 077; cf zero-trust access service-tokens create --name career-os-widget --duration 8760h > ~/.career-os-tokens/widget.json`. Do not print the file.
2. Update the two environment secrets from the files' non-secret fields (`id` and `client_id`): `ACCESS_SERVICE_TOKEN_IDS` in `infra-plan` and `infra-apply`, `ACCESS_SERVICE_CLIENTS` in `production`, for example `jq -c '[.id]' …` piped to `gh secret set ACCESS_SERVICE_TOKEN_IDS --env infra-plan`.
3. Run a release (the owner approves the infra plan in `production-approval`): the policy `career-os: named service tokens` (decision `non_identity`) lets exactly these tokens through. Then that release (or a Deploy) gives the Worker the new client IDs.
4. Copy the client ID and secret from the file into where they are used: the widget script, or the cloud environment's network secret for the operator. Then delete the file.

**Rotate:** `cf zero-trust access service-tokens refresh <id>` issues a new secret under the same ID (no infra change); put it where it is used. **Revoke:** delete the token in Cloudflare; Access refuses it at once. A leaked widget token reads the Today briefing; a leaked operator token reads the job data, and writes nothing it is not given.

The operator token is the one an agent holds, so keep it short: refresh it with a 60-day duration (`--duration 1440h`) rather than a year. The weekly check reports it while it lasts longer.

## Rotating a Cloudflare token
Create the new token with the same scopes **and an expiry date** (Cloudflare's "TTL" field; 90 days fits the quarterly rotation, so a missed rotation fails closed instead of leaving a live key) → update the secret in its environment → run the workflow that uses it → delete the old token → set the new date in `.github/credentials.json`.

## The inventory
`.github/credentials.json` lists every credential: what it opens, where it lives, who uses it, when it expires and what a leak costs. Names and dates only; this repository is public.

The **Credentials** workflow (`.github/workflows/credentials.yml`) runs every Monday with the read-only plan token. It reads the plan token's own expiry and every Access service token's expiry from Cloudflare, compares them with the inventory (`.github/scripts/credential-check.sh`), and opens or comments on one issue labelled `credentials` when something expires within 14 days, has no expiry, is missing, lasts longer than its limit, or disagrees with the inventory. The apply and deploy tokens can't be read with the plan token, so their dates are the ones you record.

**Preconditions:** the plan token needs "Access: Service Tokens Read" besides its current read scopes; without it the workflow fails at its first step (fail closed, so you notice).**Verify:** run Credentials by hand from the Actions tab. Today it should report that the Cloudflare tokens have no expiry and that the operator token lasts longer than 60 days.
**Rollback:** disable the workflow; it changes nothing in Cloudflare.

The R2 keys for the state bucket should be scoped to that one bucket (Object Read & Write on `career-os-tfstate` only). Check it in R2 → Manage API tokens when you next rotate them.

## If a token leaks
Revoke it in the Cloudflare dashboard first, then rotate. The worst case per token: `plan` reads config; `apply` can change Access and WAF (and is only usable behind an approval); `deploy` can ship a Worker (which still fails closed without Access).

The agent App key is GitHub's, not Cloudflare's: delete it on the App's page (Developer settings → GitHub Apps → the App → Private keys), generate a new one, and replace `AGENT_APP_PR_KEY` in the `agent-pr` environment. A leaked key can open pull requests in this repository and nothing more. Rotate it the same way each year, and set the new date in `.github/credentials.json`.
