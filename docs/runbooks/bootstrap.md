# Bootstrap (one time)

Cloudflare resources (Access app & MFA policy, WAF rate limit, D1 database `career-os`, AI Gateway `career-os`, DNSSEC, and service tokens) are provisioned once in Cloudflare. Continuous delivery runs from GitHub Actions (`deploy.yml`) using the `main`-only `production` environment.

## 1. Cloudflare resources & token

1. **D1 database `career-os`** and **AI Gateway `career-os`** (rate limit 30/60s sliding, logs enabled, Guardrails off).
2. **Zone hardening & DNSSEC** on the domain (`TLS 1.2` floor, `0-RTT` off, HTTPS redirect, HSTS, DNSSEC active, null SPF, reject DMARC).
3. **Cloudflare Access (`career-os` and `career-os-release` apps):**
   - Allow **Biometrics** and **Security key** in Zero Trust → Settings → Authentication → Multifactor authentication (enroll via `https://<team>.cloudflareaccess.com/AddMfaDevice`).
   - Owner policy allows your email with MFA, with a one-week session and MFA session (step-up stays 5 minutes; the owner accepted the longer window on 2026-12-22); non-identity policy admits `career-os-widget` and `career-os-operator`; `career-os-release` admits `career-os-deploy-token`.
4. **API token `career-os-deploy` (1-year expiry):**
   - Account: `Workers Scripts Edit`, `D1 Edit`, `Access: Apps and Policies Read`, `Access: Organizations Read`, `Access: Service Tokens Read`.
   - Zone (single zone): `Workers Routes Edit`, `DNS Edit`.

## 2. GitHub: environments and variables

Every secret lives in an environment restricted to branch `main` only (`ADR-046`):

| Environment | Protection | Secrets |
|---|---|---|
| `production` | Restrict to branch `main` | `CLOUDFLARE_API_TOKEN` (`career-os-deploy`), `CF_ACCOUNT_ID`, `ALLOWED_EMAIL`, `HEALTH_CHECK_CLIENT_ID`, `HEALTH_CHECK_CLIENT_SECRET` |
| `production-approval` | **Required reviewer** (manual Deploy/Release runs only) | none |
| `agent-pr` | Restrict to branch `main` | `AGENT_APP_PR_KEY` |

Also protect `main` (require `CI Gate`, require code-owner review, no force-push) and set repository variable `CF_BOOTSTRAPPED` to `true`:

```sh
gh variable set CF_BOOTSTRAPPED --repo OWNER/REPO --body true
```

## 3. Deploy

Actions → **Deploy** → Run workflow (on `main`). It resolves the D1 id and Access AUD/team domain from Cloudflare, migrates D1, deploys the Worker and sets its auth config, then smoke-tests that the unauthenticated URL is refused.

**Verify:** open the hostname in a private window → Access login → the app loads.

**Order is safe either way:** the Worker fails closed (503 without its auth config, 401 without an Access assertion).

**Rollback:** a new deployment of the older version with `cf workers deployments create` (see [deploy.md](deploy.md)).
