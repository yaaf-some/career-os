# ADR-042: Build and deploy with `cf` and the Cloudflare Vite plugin v2; one `cloudflare.config.ts`

- **Status:** accepted, 2026-12-13 (the owner: move completely, "stay on top of Cloudflare's moves").
- **Amends:** ADR-035 (the release alias is uploaded with `cf`, not Wrangler), ADR-038 (the preview and CI build use `cf build`). Supersedes the Wrangler parts of ADR-017.
- **Scope:** `apps/web/`, `apps/worker/`, `deploy.yml`, `ci.yml`, the guard hook. No live Cloudflare change is made by this PR; the next Deploy run is its first live use.

## Context

`@cloudflare/vite-plugin` v2 reads a typed `cloudflare.config.ts` and writes its build as a Build Output (`.cloudflare/output/v1`). Wrangler cannot deploy that output and ignores `cloudflare.config.ts`; `cf` (Cloudflare's CLI, beta, npm `cf`) ignores `wrangler.jsonc`. Staying on plugin v1 and Wrangler means falling behind the path Cloudflare is building, and running both means two configs that can disagree.

## Decision

1. **One config:** `apps/web/cloudflare.config.ts` replaces `apps/worker/wrangler.jsonc`. The Worker's code stays in `apps/worker/src` (`entrypoint: '../worker/src/index.ts'`); the config sits with the web app because Vite's client build is the static asset set. It is in CODEOWNERS like the file it replaces.
2. **The config is read at build time.** With `--prebuilt`, `cf` uploads what `cf build` recorded. So Deploy puts the real hostname (`CAREER_OS_HOSTNAME`), D1 id (`CAREER_OS_D1_ID`) and commit (`GIT_SHA`) in the environment of `cf build`, then greps the recorded `worker.config.json` and refuses a build that kept `career.example.com` or lost any of the three. Placeholders stay in git (AGENTS.md rule 1).
3. **Deploy never uses `cf deploy`.** It provisions missing resources by default and replaces traffic in one step. Deploy keeps the staged flow: `cf workers versions create --prebuilt` (tag, message, `--preview-alias release`, `--secrets-file`), the ADR-035 release check, then `cf workers deployments create` at 100%, then `cf workers triggers deploy --prebuilt` (cron schedules and the custom domain).
4. **Reading the result without parsing prose.** `cf` prints no version id or alias address, so Deploy reads `cf workers versions get latest` and insists its tag is this commit; the release alias address is built from the account's workers.dev subdomain, and the ADR-035 check runs only when the `career-os-release` Access app covers that host (otherwise it warns, as before). A promotion is refused if the versions serving now cannot be read, and Deploy re-lists D1 migrations after applying and stops if any remain. `cf` has no rollback command, so Deploy records the serving versions with `deployments list` before promoting, and a failed smoke test creates a deployment of those versions. Both promotion and rollback are read back, because a `cf` command can exit 0 without acting.
5. **Migrations:** `cf d1 migrations apply <database id> --dir ../worker/migrations`. Verified offline: `cf` reads the `d1_migrations` table that Wrangler wrote and reports nothing pending, and lists every migration as pending on an empty database, so production is not re-migrated.
6. **Guard:** the edit hook gets the same rules for `cf` as for Wrangler (deploy, versions and deployments writes, remote D1 writes, D1 create/delete, secrets). `cf` talks to the live account unless `--local` is given, so the D1 rules ask for `--local` instead of refusing `--remote`.
7. **Local:** `pnpm dev` runs the Worker and SPA together from the config (state in `apps/web/.cloudflare/state`, git-ignored; `pnpm --filter @career-os/web migrate:local` prepares it). The split `dev:split` mode (Worker on 8787 behind a Vite proxy) is removed; the e2e demo build stays a static bundle without the plugin. Wrangler is no longer a dependency; `npx wrangler tail career-os` remains the way to tail logs, as `cf` has none yet.

## Consequences

- (+) One typed config, checked by a test (`scheduled.test.ts` asserts the cron strings, `runWorkerFirst`, `workersDev: false`, `previewUrls: true`).
- (+) The Access JWT check on assets (`runWorkerFirst`) and the closed `workers.dev` are carried over unchanged and still tested.
- (−) `cf` is beta. Commands can change before the stable release; the version is pinned (`cf@1.1.0`) and Dependabot moves it.
- (−) The deploy flow cannot be exercised end to end without a live release. What was verified offline: `cf build`, `cf deploy --prebuilt --dry-run`, `cf workers versions create --prebuilt --dry-run` with a secrets file, `cf workers triggers deploy --dry-run`, the recorded config, migration-table compatibility, and the request bodies of `deployments create` and `versions get`. What only the first Deploy shows: the JSON shape of `versions get latest` and `deployments list`, and that `cf d1 migrations apply` is non-interactive in CI. The jq filters accept the documented shapes and fail closed (Deploy stops before promoting, or reports that it could not roll back) if they do not match.
- (−) `cf` has no D1 export or file execute yet; the runbooks say so.
