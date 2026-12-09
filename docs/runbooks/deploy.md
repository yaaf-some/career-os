# Deploy and roll back

**Normal path:** merge a PR (CI Gate green) → `release.yml` runs on `main`. If the merge changed `infra/`, the Infra workflow runs first (plan, then the apply that waits for your approval) and Deploy starts only after the apply succeeds; if not, Deploy starts at once. `deploy.yml` then runs: tests, resolve D1 id, resolve the public hostname from the Access app in Cloudflare (it is never written in the repo; the route in `wrangler.jsonc` is a placeholder replaced at deploy), `wrangler d1 migrations apply --remote`, `wrangler deploy`, set the Worker's auth config from Cloudflare, then a smoke test that the unauthenticated URL is refused.

**If the apply is rejected or fails,** Deploy is skipped. Fix the cause, then run the **Deploy** workflow by hand (Actions, Deploy, Run workflow), or push the fix and let the release run again.

**Manual redeploy:** run the **Deploy** workflow from the Actions tab; it does not wait for Infra.

**Migration rule (expand/contract):** the new Worker version and the previous one must both work against the migrated schema. Add columns/tables first (deploy), remove old ones in a later change.

## Roll back the Worker
```sh
cd worker && npx wrangler deployments list
npx wrangler rollback            # previous version; or: rollback <version-id>
```
Verify: `npx wrangler tail` while loading the app; no `unhandled` events.

## Roll back a migration
Migrations are forward-only. Fix forward with a new numbered migration, or restore from Time Travel ([d1-restore.md](d1-restore.md)) if data was damaged.

## Failed deploy
The Actions run stops before `wrangler deploy` if tests or migrations fail; the live Worker is unchanged. Fix and re-run via `workflow_dispatch`.
