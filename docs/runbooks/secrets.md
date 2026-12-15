# Secrets and tokens

All CI secrets live in GitHub **environment** secrets, in environments that admit branch `main` only, so no other branch, pull request or agent session can read them (ADR-046); the rest live in Cloudflare. There are no repository secrets once the one-time move below is done. ADR-047 cut the number of stored values: the R2 state keys come from the job's own token, state is stored unencrypted, account and zone IDs are repository variables, and Deploy reads the service clients and the owner email from Cloudflare. CI fails a job that reads a secret outside `infra-plan`, `infra-apply`, `production` or `agent-pr` (`.github/scripts/secret-envs.py`), and the weekly ruleset conformance run fails when one of those environments admits another branch. None are in the repo, `cloudflare.config.ts`, tfvars or logs. gitleaks runs on every PR; if it fires, treat the value as leaked and rotate it first.

| Secret | Scope | Lives in | Rotate |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` (plan) | read-only config, plus R2 Storage edit for the state lock and the saved plan (token `career-os-plan`) | env `infra-plan` | yearly; set an expiry |
| `CLOUDFLARE_API_TOKEN` (write) | Access, WAF, D1, AI Gateway, R2 Storage edit (token `career-os-apply`) | env `infra-apply` (main only; held until the owner approves the apply as its required reviewer) | yearly; set an expiry |
| `CLOUDFLARE_API_TOKEN` (deploy) | Workers, D1, routes, DNS, Access apps, policies and service tokens read (token `career-os-deploy`) | env `production` | yearly; set an expiry |
| `AGENT_APP_PR_KEY` | the `career-os-agent` GitHub App: opens PRs in this repository (ADR-030) | env `agent-pr`, `main` only (+ password manager) | yearly; GitHub App keys do not expire, so the inventory's date is the rotation date |
| `ALLOWED_EMAIL` | the owner identity, written into the Access policy | envs `infra-plan`, `infra-apply`; Deploy reads it back from the policy for the Worker | on identity change |
| `CF_ACCOUNT_ID`, `CF_ZONE_ID` | identifiers, not secret | **repository variables** | never |
| *Going away (ADR-047, second PR):* `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY`, `TOFU_STATE_PASSPHRASE`, the secret copies of `CF_ACCOUNT_ID` / `CF_ZONE_ID`, `ACCESS_SERVICE_TOKEN_IDS`, `ACCESS_SERVICE_CLIENTS`, `ALLOWED_EMAIL` in `production` | read only as fallbacks until the first release apply has rewritten state without encryption | as before | delete after the second PR merges |
| `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` (optional) | the Adzuna job feed | Worker secret only, set by you in Cloudflare (below); unset leaves the feed off | when Adzuna asks |
| `USAJOBS_API_KEY` / `USAJOBS_EMAIL` (optional) | the USAJOBS job feed; the email is personal data, so it lives only here | Worker secret only, set by you in Cloudflare (below); unset leaves the feed off | when USAJOBS asks |
| `CF_ANALYTICS_TOKEN` (optional) | the token `career-os-app-read`, read only: the free-plan meter ([free-plan.md](free-plan.md)) and the daily key check (below) | Worker secret only, set by you in Cloudflare (below); Deploy sets `CF_ACCOUNT_ID` beside it | yearly; set an expiry |

The Worker's own auth config (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ALLOWED_EMAIL`, `SERVICE_CLIENTS`) is **set by the Deploy workflow** from Cloudflare's API: the email from the policy `career-os: owner only`, and the service clients from the Access service tokens named `career-os-widget` and `career-os-operator` (`.github/scripts/service-clients.sh`). There is nothing to paste by hand.

## The app's own keys: set on the Worker, never in GitHub

The feed keys and `CF_ANALYTICS_TOKEN` are Worker secrets that only Cloudflare holds (ADR-046 decision 4); GitHub does not hold them and Deploy never sends them. Deploy uploads each new version with only its auth config, and Cloudflare keeps every secret left out of that upload from the previous version. Deploy also proves it each release: it compares the secret names of the version before and after the upload and refuses to promote one that lost any.

To set or replace a key, either:

- **Dashboard:** Workers & Pages → `career-os` → Settings → Variables and Secrets → Add (type Secret), or edit the existing one.
- **`cf`, from your own terminal:** `read -rs v && pnpm exec cf workers secrets update ADZUNA_APP_KEY --worker career-os --type secret_text --text "$v"; unset v` (run in `apps/web`; `read -rs` keeps the value off the screen and out of your shell history).

Either way the Worker is then marked as last changed outside a release, and `cf workers versions create` refuses to upload the next version from CI. The next release sees that and goes live with `cf deploy --force` instead, without the check at its release address; the smoke test and rollback still run, and the release after it is back on the normal path ([deploy.md](deploy.md)).

To turn a feed or the meter off, delete the secret the same way. When moving from the old setup, delete these keys from GitHub too (`gh secret delete <name>`, and with `--env production` if they were copied there).

## Moving the repository secrets into environments (owner, once)

The workflows already read every secret from the job's environment, and an environment secret wins over a repository secret of the same name, so nothing breaks while both exist. In your own terminal (`gh secret set` prompts for each value):

1. Limit `infra-plan` to branch `main` like the others (Settings → Environments → the environment → Deployment branches and tags → Selected branches → `main`).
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
2. Tag it `app` = `career-os` (dashboard: the token → Edit → Tags). The policy `career-os: named service tokens` (decision `non_identity`) lets in every token with that tag, so no GitHub secret or infra change is needed (ADR-047). Keep the name exactly `career-os-widget` or `career-os-operator`: Deploy maps names to roles.
3. Run Deploy (or wait for the next release): it reads the client IDs from Cloudflare and gives them to the Worker.
4. Copy the client ID and secret from the file into where they are used: the widget script, or the cloud environment's network secret for the operator. Then delete the file.

**Rotate:** `cf zero-trust access service-tokens refresh <id>` issues a new secret under the same ID (no infra change); put it where it is used. **Revoke:** delete the token in Cloudflare; Access refuses it at once. A leaked widget token reads the Today briefing; a leaked operator token reads the job data, and writes nothing it is not given.

The operator token is the one an agent holds, so keep it short: refresh it with a 60-day duration (`--duration 1440h`) rather than a year. The daily check reports it while it lasts longer.

## Rotating a Cloudflare token
Create the new token with the same scopes **and an expiry date** (Cloudflare's "TTL" field; one year at most, so a missed rotation fails closed instead of leaving a live key) as an **account** token named exactly as the inventory's `match` (`career-os-plan`, `career-os-apply`, `career-os-deploy`, `career-os-app-read`) → update the secret where it lives → run the workflow that uses it → delete the old token → set the new date in `.github/credentials.json`.

## The inventory and the daily key check
`.github/credentials.json` lists every credential: what it opens, where it lives, who uses it, when it expires and what a leak costs. Names and dates only; this repository is public.

The Worker checks it every day on its daily Cron, and once more on the first scheduled run after each release (ADR-046 decisions 6 to 8; `apps/worker/src/credentials/`). With the read-only key `CF_ANALYTICS_TOKEN` it lists the account's API tokens and the Access service tokens, and reads the last day of the account's audit log. It writes one plain line for each thing that needs you:

- a key that expires within 14 days, has expired, has no expiry, lasts longer than its limit, is missing from Cloudflare, or whose date disagrees with the inventory;
- an API token, account member, Access policy, application or service token created, changed or deleted in the last day by anyone other than the tokens `career-os-apply` and `career-os-deploy` (that includes you in the dashboard, so a line after your own change is expected).

The lines show in the Port's Ice house (lit while there are any), in `GET /api/today` and on the widget. Keys that Cloudflare can't list (the R2 keys, the state passphrase, the GitHub App key) are checked against the date you record. Only the count of lines is logged; no ID, email or key value is kept or logged.

**Preconditions:** the token `career-os-app-read` has, all read only: Account Analytics Read, Account API Tokens Read, Access: Service Tokens Read, and Audit Logs Read. A missing one shows as its own line ("The key check cannot read …"), so you notice.
**Verify:** after a release, open the Ice house: it says when the check last ran, and lists any lines. A check that stopped running says so after two days.
**Rollback:** delete `CF_ANALYTICS_TOKEN` from the Worker; the check then shows one line saying it cannot run, and the meter turns off. Nothing in Cloudflare changes.

The R2 keys for the state bucket should be scoped to that one bucket (Object Read & Write on `career-os-tfstate` only). Check it in R2 → Manage API tokens when you next rotate them.

## If a token leaks
Revoke it in the Cloudflare dashboard first, then rotate. The worst case per token: `plan` reads config; `apply` can change Access and WAF (and is only usable behind an approval); `deploy` can ship a Worker (which still fails closed without Access).

The agent App key is GitHub's, not Cloudflare's: delete it on the App's page (Developer settings → GitHub Apps → the App → Private keys), generate a new one, and replace `AGENT_APP_PR_KEY` in the `agent-pr` environment. A leaked key can open pull requests in this repository and nothing more. Rotate it the same way each year, and set the new date in `.github/credentials.json`.
