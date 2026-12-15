# Bootstrap (one time, no local machine)

Everything runs in GitHub Actions, so it works from any Claude cloud session, a phone or a browser. The only things done by hand are the ones that must be: creating the credentials and the approval gate. Nothing here needs a laptop, a local `tofu`, or local state.

**Prerequisites:** the Cloudflare zone is active; **R2 is enabled** on the account (dashboard → R2 → enable; the free allowance is enough, but Cloudflare may ask for a payment method).

## 1. Create the state bucket and credentials (Cloudflare dashboard)

| What | Scope | Used by |
|---|---|---|
| R2 bucket `career-os-tfstate` | private, no public access | OpenTofu state |
| API token `plan` | Read-only: Access: Apps and Policies Read, Zone Read, Zone Settings Read, DNS Read, Zone WAF Read, D1 Read, AI Gateway Read; plus **Workers R2 Storage Edit** (state lock and saved plan) | `infra-plan` |
| API token `apply` | Access: Apps and Policies Edit, Zone WAF Edit, Zone Settings Edit, DNS Edit, Zone Read, D1 Edit, AI Gateway Edit, **Workers R2 Storage Edit** | `infra-apply` |
| API token `deploy` | Workers Scripts Edit, D1 Edit, Workers Routes Edit (zone), DNS Edit (zone), Access: Apps and Policies Read, Access: Organizations Read, Access: Service Tokens Read | `production` |

Each token is limited to this account and this zone, and gets a short expiry you will rotate (see [secrets.md](secrets.md)). There is no separate R2 key pair: the infra jobs derive S3 keys from the plan or apply token (ADR-047), and `career-os-tfstate` is the account's only bucket, so account-wide R2 permission reaches only it. Keep it the only bucket, or this stops being true.

## 2. GitHub: secrets and environments

No repository secrets: every secret is an environment secret, and every environment that holds one admits branch `main` only, so no other branch can read it (ADR-046). Account and zone IDs are not secret and are repository variables (ADR-047). Until the second ADR-047 PR removes state encryption, the infra environments also hold `TOFU_STATE_PASSPHRASE`.

Environments, each with its own `CLOUDFLARE_API_TOKEN` secret and the others listed in [secrets.md](secrets.md):

| Environment | Token | Protection |
|---|---|---|
| `infra-plan` | `plan` | Restrict to branch `main` |
| `infra-apply` | `apply` | Restrict to branch `main`. **Required reviewer: you.** A plan that changes something waits for your approval here, and GitHub holds the apply token back until you give it; the job refuses to run without a reviewer (ADR-047). |
| `production` | `deploy` | Restrict to branch `main` |

Also: protect `main` (require `CI Gate`, no force-push).

### Commands (run in your own terminal, logged in with `gh auth login`)

Agent sessions cannot reach these API paths, so you run them. `gh secret set` with no `--body` prompts for the value, which keeps secrets out of shell history and out of this repository. Replace `OWNER/REPO` once with the real repository.

```sh
export REPO=OWNER/REPO   # or, inside a clone: REPO=$(gh repo view --json nameWithOwner --jq .nameWithOwner)

# Environments
gh api -X PUT "repos/$REPO/environments/infra-plan"
gh api -X PUT "repos/$REPO/environments/production"
gh api -X PUT "repos/$REPO/environments/infra-apply"  # then add yourself as its required reviewer in Settings (ADR-047)

# Not secret: account and zone IDs (each prompts for its value)
for v in CF_ACCOUNT_ID CF_ZONE_ID; do
  echo ">>> variable $v"
  gh variable set "$v" --repo "$REPO"
done

# The owner email, for the Access policy (Deploy reads it back from that policy)
for e in infra-plan infra-apply; do
  echo ">>> ALLOWED_EMAIL for $e"
  gh secret set ALLOWED_EMAIL --repo "$REPO" --env "$e"
done

# Per-environment Cloudflare tokens (each prompts for its value)
echo ">>> CLOUDFLARE_API_TOKEN for infra-plan (the plan token)"
gh secret set CLOUDFLARE_API_TOKEN --repo "$REPO" --env infra-plan
echo ">>> CLOUDFLARE_API_TOKEN for infra-apply (the apply token)"
gh secret set CLOUDFLARE_API_TOKEN --repo "$REPO" --env infra-apply
echo ">>> CLOUDFLARE_API_TOKEN for production (the deploy token)"
gh secret set CLOUDFLARE_API_TOKEN --repo "$REPO" --env production
```

Then restrict `infra-plan`, `infra-apply` and `production` to the `main` branch (Settings → Environments → Deployment branches and tags → Selected branches), protect `main` (Settings → Branches), and last of all:

```sh
gh variable set CF_BOOTSTRAPPED --repo "$REPO" --body true
```

Finally, set the repository **variable** `CF_BOOTSTRAPPED` to `true`. Until then the Infra and Deploy workflows stay skipped, so merges don't produce failing runs.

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
