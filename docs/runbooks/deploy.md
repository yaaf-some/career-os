# Deploy and roll back

**Normal path:** merge a PR (CI Gate green) → `release.yml` runs on `main`. If the merge changed anything under `infra/` that affects the plan (not `infra/scripts`, markdown or `*.example` files), the Infra workflow runs first (plan, then the apply that waits for your approval) and Deploy starts only after the apply succeeds; if not, Deploy starts at once. Deploy does not ask for a second approval: your approval of the PR is the release approval. It first checks that every commit the push brought is the squash merge of exactly one PR, and refuses otherwise. The ruleset already held any protected-path PR for your code-owner review, so Deploy does not re-check it ([change-control.md](change-control.md), ADR-041). `deploy.yml` then runs: tests, resolve D1 id, resolve the public hostname from the Access app in Cloudflare (it is never written in the repo; `apps/web/cloudflare.config.ts` holds a placeholder and reads the real values from the environment), `cf build` (which evaluates that config, so the hostname, D1 id and commit are recorded in the build, and Deploy refuses a build that kept the placeholder or lost a value), record a D1 restore point, `cf d1 migrations apply` (remote by default), upload the prebuilt Worker as a version with its auth config (`cf workers versions create --prebuilt`, secrets read from Cloudflare), check that version at its own release address, promote it (`cf workers deployments create` at 100%, read back from `deployments list`), then a smoke test that the unauthenticated URL is refused (details below), then `cf workers triggers deploy --prebuilt`, which applies the Cron Triggers and the custom domain from the config. A version upload ships code only, never the cron schedules, so without that last step the scheduled handler (discovery, extraction, scoring) never runs. ADR-042 records why Deploy uses `cf` and not Wrangler. To check them: the Worker's logs in the dashboard show `cron` events every 15 minutes.

**Versioned, with a restore point.** Deploy first records a D1 Time Travel bookmark (shown in the job summary under "Restore point"; the deploy refuses to migrate without one), applies migrations, then uploads the Worker as a version with its auth config attached, checks it, promotes it to 100%, and smoke-tests it. The check before promotion (ADR-035): the version is uploaded with the preview alias `release`, so it answers at `release-career-os.<subdomain>.workers.dev` before any visitor gets it (`cf` prints no alias address, so Deploy builds it from the account's workers.dev subdomain and checks only when the `career-os-release` Access app covers that same host; otherwise it warns). There an unauthenticated request must be refused, and Deploy's own service token (`career-os-deploy-token`, which may read `/healthz` only) must get `/healthz` answering 200 with the commit being shipped, within about a minute. If the new version answers wrongly, the job fails and nothing is promoted. If Access or a Cloudflare check refuses the token, or the token's secrets or the `career-os-release` Access app are missing, the job warns and goes on ([secrets.md](secrets.md)). After promotion, the smoke test checks that an unauthenticated request to the site is refused (3xx or 4xx; 2xx, 5xx or no answer fails), which proves the front door is closed; if it fails, the job rolls the Worker back to the previous deployment automatically. A failure before promotion changes nothing live. Larger checks (user journeys, canaries, rollback on live error rates) are left out on purpose at this size. A Worker rollback does not undo migrations: use the bookmark ([d1-restore.md](d1-restore.md)) only if data was damaged, otherwise fix forward.

**If the apply is rejected or fails,** Deploy is skipped. Fix the cause, then run the **Deploy** workflow by hand (Actions, Deploy, Run workflow), or push the fix and let the release run again.

**Manual redeploy:** run the **Deploy** workflow from the Actions tab; it does not wait for Infra, and it always waits for your approval in `production-approval`, because a manual run comes through no PR review.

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
