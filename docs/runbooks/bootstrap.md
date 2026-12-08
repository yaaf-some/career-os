# Bootstrap (one time)

**When:** first deploy to a Cloudflare account. **Needs:** Node 22+, a Cloudflare account with the zone active, OpenTofu ≥ 1.8.

1. **Create a scoped infra token** (dashboard → My Profile → API Tokens): Access: Apps and Policies Edit, Zone WAF Edit (this zone), Zone Read. `export CLOUDFLARE_API_TOKEN=...`
2. **Plan and apply infra:**
   ```sh
   cd infra
   cp terraform.tfvars.example terraform.tfvars   # fill in account_id, zone_id, allowed_email
   tofu init && tofu plan -out plan.out           # read it
   tofu apply plan.out
   tofu output access_aud
   ```
3. **Create the database** and put the printed `database_id` in `worker/wrangler.jsonc`:
   ```sh
   cd worker && npm ci && npx wrangler d1 create career-os
   ```
4. **Set Worker secrets** (values: Access team domain `<team>.cloudflareaccess.com`, the AUD from step 2, the owner email):
   ```sh
   npx wrangler secret put ACCESS_TEAM_DOMAIN
   npx wrangler secret put ACCESS_AUD
   npx wrangler secret put ALLOWED_EMAIL
   ```
5. **First deploy** (builds web first): `cd web && npm ci && npm run build && cd ../worker && npx wrangler d1 migrations apply career-os --remote && npx wrangler deploy`
6. **GitHub:** create environment `production` with secrets `CLOUDFLARE_API_TOKEN` (Workers Scripts Edit + D1 Edit only) and `CLOUDFLARE_ACCOUNT_ID`. Require the `CI Gate` check on `main`.

**Verify:** open the hostname in a private window → Access login → app loads. `curl -i https://<host>/healthz` without a session returns the Access login redirect, not content.
**Rollback:** `npx wrangler rollback`; `tofu destroy` removes Access/WAF (the hostname becomes unprotected only if the Worker is still deployed, so unroute the Worker first).
