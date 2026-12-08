# Deploy and roll back

**Normal path:** merge a PR (CI Gate green) → `deploy.yml` runs on `main`: tests, resolve D1 id, `wrangler d1 migrations apply --remote`, `wrangler deploy`, set the Worker's auth config from Cloudflare, then a smoke test that the unauthenticated URL is refused.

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
