# Import the earlier app's data

Loads the earlier Rust app's backup (sources, jobs with posting text, applications, job events) into D1. It is an owner step: the data is personal, so it never goes through git or CI. Plan and rationale: [import-plan-icloud-career.md](../import-plan-icloud-career.md).

**What it does not do.** Fit results and scores are not imported; the scoring engine recomputes them. Integration config, passkeys, push subscriptions, mail threads, calendar events, drafts and the Gmail and Linear ids are left behind on purpose. The profile, fact bank, rules and AI usage history are separate imports (not built yet).

## Steps (desktop or any machine logged in to Cloudflare)
1. **Check the schema is deployed.** The ADR-024 migrations (0002 to 0005) must be live: a successful Deploy after they merged.
2. **Make the SQL from a copy of the backup, outside the repo.** From `worker/`:
   ```sh
   node tools/import-backup/cli.ts <backup>.db /path/outside/the/repo/import.sql
   ```
   It opens the backup read-only and prints counts only. It refuses to write inside a git repository. Check the counts against what you expect (about 56 sources, 200 jobs, a handful of applications).
3. **Take a restore point:** `npx wrangler d1 time-travel info career-os` (or `cf d1 time-travel get-bookmark <database-id>`) and note the bookmark.
4. **Load it:** `npx wrangler d1 execute career-os --remote --file /path/outside/the/repo/import.sql`. Every statement is `INSERT OR IGNORE` keyed on the original ids, so running it twice changes nothing the second time. It changes the production database, so it needs your go-ahead.
   - **With the `cf` CLI instead of Wrangler** (Wrangler needs an API token in a non-interactive shell; `cf` uses its OAuth login): `cf d1 query` has no file option, so split the file into chunks of whole statements under about 400 KB (split on `;` outside quoted strings, and keep the order: sources, jobs, applications, events, or foreign keys fail), then run each with `cf d1 query <database-id> --sql="$(cat chunk.sql)"`. Write `--sql=` with the equals sign: the file starts with a `--` comment, which `--sql <value>` reads as another flag.
5. **Verify:** `npx wrangler d1 execute career-os --remote --command "SELECT count(*) FROM jobs"` (or `cf d1 query <database-id> --sql "..."`), then open the app and look at Search.
6. **Delete `import.sql`.** It holds personal data.
7. **Undo, if needed:** restore the bookmark ([d1-restore.md](d1-restore.md)).

## Limits it respects
D1 rejects a statement over 100 KB; a posting longer than that is trimmed and counted in the report (`truncatedPostingText`). The file is one `d1 execute` of a few hundred statements, far under the free plan's 100,000 rows written per day.

## Done (2026-12-09)
The 2026-12-09 backup was loaded with the `cf` route above: 56 sources, 201 jobs, 7 applications, 12 events. The SQL and the backup copy were deleted afterwards.

## After the import
Rescan to refresh postings and let the engine score them; compare with the old board snapshot as the regression check (step 4 of the import plan).
