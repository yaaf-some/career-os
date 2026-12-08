# Secrets and tokens

All secrets live in GitHub (repository or environment secrets) or in Cloudflare. None are in the repo, `wrangler.jsonc`, tfvars or logs. gitleaks runs on every PR; if it fires, treat the value as leaked and rotate it first.

| Secret | Scope | Lives in | Rotate |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` (read-only) | Plan | env `infra-plan` | quarterly |
| `CLOUDFLARE_API_TOKEN` (write) | Access, WAF, D1 | env `infra-apply` (reviewer-gated) | quarterly |
| `CLOUDFLARE_API_TOKEN` (deploy) | Workers, D1, routes, DNS, Access read | env `production` | quarterly |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | one bucket, object read/write | repo | quarterly |
| `TOFU_STATE_PASSPHRASE` | decrypts state and plans | repo (+ password manager) | only with a state re-key |
| `CF_ACCOUNT_ID`, `CF_ZONE_ID` | identifiers (masked) | repo | never |
| `ALLOWED_EMAIL` | the owner identity | repo; becomes a Worker secret on deploy | on identity change |

The Worker's own auth config (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ALLOWED_EMAIL`) is **set by the Deploy workflow** from Cloudflare's API and the `ALLOWED_EMAIL` secret. There is nothing to paste by hand.

## Rotating a Cloudflare token
Create the new token with the same scopes and a new expiry → update the secret in its environment → run the workflow that uses it → delete the old token.

## If a token leaks
Revoke it in the Cloudflare dashboard first, then rotate. The worst case per token: `plan` reads config; `apply` can change Access and WAF (and is only usable behind an approval); `deploy` can ship a Worker (which still fails closed without Access).
