# Bootstrap (one time, no local machine)

Everything runs in GitHub Actions, so it works from any Claude cloud session, a phone or a browser. The only things done by hand are the ones that must be: creating the credentials and the approval gate. Nothing here needs a laptop, a local `tofu`, or local state.

**Prerequisites:** the Cloudflare zone is active; **R2 is enabled** on the account (dashboard → R2 → enable; the free allowance is enough, but Cloudflare may ask for a payment method).

## 1. Create the state bucket and OIDC broker credentials (Cloudflare dashboard)

| What | Scope | Used by |
|---|---|---|
| R2 bucket `career-os-tfstate` | private, no public access | OpenTofu state |
| R2 parent API token | **Object Read & Write, `career-os-tfstate` only** | `career-os-sts` (vends 15-min R2 temp creds) |
| API token `career-os-sts-master` | `Account API Tokens: Edit`, `Workers R2 Storage: Edit`, plus single-zone permissions (`Zone: Read`, `Zone Settings: Edit`, `DNS: Edit`, `Zone WAF: Edit`, `Workers Routes: Edit`) | `career-os-sts` (mints 15-min plan/apply/deploy tokens) |

Deploy `apps/sts` once and set its Worker secrets (`CF_MASTER_TOKEN`, `CF_ACCOUNT_ID`, `CF_ZONE_ID`, `R2_PARENT_ACCESS_KEY_ID`, `TOFU_STATE_PASSPHRASE`, `ALLOWED_EMAIL`, `HEALTH_CHECK_CLIENT_ID`, `HEALTH_CHECK_CLIENT_SECRET`); see [secrets.md](secrets.md). `TOFU_STATE_PASSPHRASE` is a long random string; losing it makes the state unreadable, so keep a copy in your password manager.

## 2. GitHub: environments and variables (zero Cloudflare secrets)

GitHub holds **no** Cloudflare, R2, email, or OpenTofu secrets (`ADR-047`). Only `agent-pr` holds `AGENT_APP_PR_KEY`. Every environment admits branch `main` only:

| Environment | Protection |
|---|---|
| `infra-plan` | Restrict to branch `main` |
| `infra-apply` | Restrict to branch `main` + **required reviewer** (the owner) |
| `production` | Restrict to branch `main` |
| `production-approval` | **Required reviewer** (manual Deploy/Release runs only) |
| `agent-pr` | Restrict to branch `main` (holds `AGENT_APP_PR_KEY`) |

Also: protect `main` (require `CI Gate`, require code-owner review, no force-push), set repository variable `STS_URL` to your `career-os-sts` URL, and once ready set repository variable `CF_BOOTSTRAPPED` to `true`:

```sh
export REPO=OWNER/REPO
gh variable set STS_URL --repo "$REPO" --body "https://career-os-sts.<subdomain>.workers.dev"
gh variable set CF_BOOTSTRAPPED --repo "$REPO" --body true
```

Until `CF_BOOTSTRAPPED` is `true`, Infra and Deploy workflows stay skipped so merges don't produce failing runs.

## 2b. Allow MFA methods in Access (one dashboard click-through)

The owner policy requires a second factor: a passkey (biometrics) or a security key, on top of the emailed one-time PIN. Access only offers that once the account allows those methods. Zero Trust dashboard → Settings → Authentication → Multifactor authentication: allow **Biometrics** and **Security key**; leave the global requirement off (the policy sets it for this app). Do this before the first Infra apply.

Enrollment happens in the Access App Launcher at your team domain, which `infra/access.tf` creates (owner only, no second factor, so the first enrollment is possible). Without the launcher, a login that needs the second factor lands on "Please contact your administrator to enable the Access App Launcher" and never reaches the app (seen on 2026-12-09). To enroll, open `https://<team>.cloudflareaccess.com/AddMfaDevice`, log in with the emailed code, and add Face ID or Touch ID; then open the app. Register two (for example phone and laptop) so losing one does not lock you out. If you are locked out anyway, set `mfa_authenticators` aside by reverting the policy change in a PR and approving the Infra apply; your Cloudflare account login is unaffected.

## 3. Run it

1. Actions → **Infra** → Run workflow (on `main`). The `plan` job prints the plan in its summary. Read it: it should create one Access app, one policy (with the MFA setting), one WAF ruleset and one D1 database, and nothing else.
2. Approve the `apply` job when prompted.
   The zone already holds an empty `http_ratelimit` ruleset that Cloudflare created, and a zone can have only one, so `waf.tf` imports it instead of creating another. The Access MFA policy needs **Security key** allowed in Zero Trust → Settings → Authentication → Multifactor authentication (§2b) or the apply fails on the policy.
3. Actions → **Deploy** → Run workflow. It resolves the D1 id and the Access AUD/team domain from Cloudflare, migrates D1, deploys the Worker and sets its auth config, then smoke-tests that the unauthenticated URL is refused.

**Verify:** open the hostname in a private window → Access login → the app loads. The Deploy job's smoke test already proved the unauthenticated path is closed.

**Order is safe either way:** the Worker fails closed (503 without its auth config, 401 without an Access assertion), so deploying before Access exists never exposes data.

**Rollback:** a new deployment of the older version with `cf workers deployments create` (see [deploy.md](deploy.md)). To remove protection deliberately, change the code and run the Infra workflow; the D1 database cannot be destroyed by OpenTofu (`prevent_destroy`).

## DNSSEC

The first apply turns DNSSEC signing on. It only protects the domain once the parent zone has the matching DS record.

- **Domain on Cloudflare Registrar (this project's case): nothing to do.** Cloudflare publishes CDS and CDNSKEY records, and the Registrar scans them and sends the DS to the registry, "one to two days after you first enable DNSSEC" (Cloudflare Registrar docs, "Enable DNSSEC"). Until then `cf dns dnssec get -z <zone>` reads `pending`; afterwards it reads `active`, and ICANN lookup shows `signedDelegation`. Check that the zone advertises its key with `dig +short CDS <domain>`.
- **Domain at another registrar:** copy the `dnssec_ds` output from the Infra run (or Cloudflare dashboard → DNS → Settings → DNSSEC) into that registrar's DNSSEC page, once.

## Leftovers from the self-hosted setup

The earlier self-hosted setup left DNS records, an Access application, a tunnel and a firewall rule in the Cloudflare account; all are removed. Before the first deploy, confirm the zone has no record on the app hostname: the Worker's custom domain cannot be created over an existing record, and a DNS-only hostname would bypass Access.

If the bare address ever shows that page again, list the zone's `http_request_firewall_custom` ruleset (`cf rulesets list -z <zone>`, then `cf rulesets get <id> -z <zone>`) before suspecting Access. OpenTofu does not manage that ruleset.

The account's One-Time PIN login method is still in use by Access; leave it.
