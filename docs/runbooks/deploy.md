# Deploy and roll back

**Normal path:** merge a PR (CI Gate green) → Release classifies the immediate main push. Docs, tests and protected workflow-only changes skip production. A runtime change uses the most recent successful actual Deploy job as its provenance baseline, not a successful Release that skipped Deploy. Failed runtime changes remain outstanding until the next qualifying runtime release or an owner-approved manual release. Missing or ambiguous history fails closed; use manual Release/Deploy with approval. Deploy checks each intervening first-parent commit came from exactly one merged PR. The ruleset holds protected paths for the owner's review ([change-control.md](change-control.md), ADR-041).

The secretless build tests and builds Worker/static assets. Its only deployment handoff is a bounded data-only archive. Deploy independently acquires an exact reviewed commit's protected Cloudflare config and D1 migrations, installs the separate protected frozen CLI lock with lifecycle scripts and caching disabled, then validates the archive in an isolated directory and reconstructs the Cloudflare Build Output metadata from reviewed config. It does not use application manifests, a CLI, migrations or deploy configuration from the build archive. The prebuilt dry run precedes any production secret mapping. It resolves the D1 ID and hostname, records a restore point, applies migrations, uploads and checks a Worker version, promotes it, smoke-tests and applies cron/custom-domain triggers. ADR-042 explains the CLI. Deploy tooling and the artifact format must be updated together in an owner-reviewed workflow PR; this is a CI trust-boundary mitigation, not an independent signed-release or reproducible-build guarantee. The runtime code itself still runs remotely with its allowed bindings; neither a successful CI test nor this boundary is an attestation of its behavior.

**Versioned, with a restore point.** Deploy first records a D1 Time Travel bookmark (shown in the job summary under "Restore point"; the deploy refuses to migrate without one), applies migrations, then uploads the Worker as a version with its auth config attached, checks it, promotes it to 100%, and smoke-tests it. The check before promotion (ADR-035): the version is uploaded with the preview alias `release`, so it answers at `release-career-os.<subdomain>.workers.dev` before any visitor gets it (`cf` prints no alias address, so Deploy builds it from the account's workers.dev subdomain and checks only when the `career-os-release` Access app covers that same host; otherwise it warns). There an unauthenticated request must be refused, and Deploy's own service token (`career-os-deploy-token`, which may read `/healthz` only) must get `/healthz` answering 200 with the commit being shipped, within about a minute. If the new version answers wrongly, the job fails and nothing is promoted. If Access or a Cloudflare check refuses the token, or the token's secrets or the `career-os-release` Access app are missing, the job warns and goes on ([secrets.md](secrets.md)). After promotion, the smoke test checks that an unauthenticated request to the site is refused (3xx or 4xx; 2xx, 5xx or no answer fails), which proves the front door is closed; if it fails, the job rolls the Worker back to the previous deployment automatically. A failure before promotion changes nothing live. Larger checks (user journeys, canaries, rollback on live error rates) are left out on purpose at this size. A Worker rollback does not undo migrations: use the bookmark ([d1-restore.md](d1-restore.md)) only if data was damaged, otherwise fix forward.

**After a key change in Cloudflare:** adding, changing or deleting a Worker secret in the dashboard (or with the API) marks the Worker as last changed there, and `cf workers versions create` then refuses to upload in CI ("Aborting the upload operation because of conflicts"); cf 1.1.0 has no override for that command. Deploy reads the mark (`last_deployed_from` on the Worker) before uploading. When it is `dash` or `api`, Deploy records what serves, uploads with `cf deploy --prebuilt --force` (cf's documented override), and the new version is live at once: the release-address check is skipped and the summary says so, the smoke test still runs, and any failure before the smoke test passes rolls back to what served before. The release after it takes the normal path again. Found 2026-12-15, when the key `CF_ANALYTICS_TOKEN` was added in the dashboard and two releases stopped at the upload.

**Manual redeploy:** run the **Deploy** workflow from the Actions tab; it always waits for your approval in `production-approval`, because a manual run comes through no PR review.

**Migration rule (expand/contract):** the new Worker version and the previous one must both work against the migrated schema. Add columns/tables first (deploy), remove old ones in a later change.

## Roll back the Worker
`cf` has no rollback command: rolling back is a new deployment of an older version.
```sh
cd apps/web
cf workers deployments list --worker career-os      # the first entry serves now; note its versions
cf workers deployments create --worker career-os --strategy percentage \
  --versions '[{"version_id":"<older version id>","percentage":100}]'
cf workers deployments list --worker career-os      # read it back: a command can exit 0 without acting
```
Verify: `npx wrangler tail career-os` while loading the app (`cf` has no live tail yet); no `unhandled` events.

## Roll back a migration
Migrations are forward-only. Fix forward with a new numbered migration, or restore from Time Travel ([d1-restore.md](d1-restore.md)) if data was damaged.

## Failed deploy
The Actions run stops before the upload if tests, the build or migrations fail; the live Worker is unchanged. Fix and re-run via `workflow_dispatch`.
