# Restore the database (D1 Time Travel)

D1 keeps point-in-time history (7 days on the free plan, verified 2026-12-09, `docs/research/2026-12-verified-limits.md`). Every deploy records a bookmark before it migrates; it is in that run's job summary under "Restore point".

`cf` takes the database id, not its name (`cf d1 list` shows it).

```sh
cd apps/web
cf d1 time-travel get-bookmark <database-id>                     # current bookmark
cf d1 time-travel restore <database-id> --timestamp 2026-01-02T03:04:05Z
```
Restore returns a bookmark for the pre-restore state; keep it so the restore itself can be undone with `--bookmark <id>`.

**Export a copy first:** `cf` has no D1 export yet; use the dashboard's export, or `npx wrangler d1 export` from a scratch directory (outside the repo) that holds a one-binding Wrangler config for the database. The file contains personal data: keep it out of the repo.
**Verify:** `cf d1 query <database-id> --sql "SELECT count(*) FROM jobs"` and load the app.
