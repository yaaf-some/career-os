# Restore the database (D1 Time Travel)

D1 keeps point-in-time history (7 days on the free plan, verified 2026-12-09, `docs/research/2026-12-verified-limits.md`). Every deploy records a bookmark before it migrates; it is in that run's job summary under "Restore point".

```sh
cd worker
npx wrangler d1 time-travel info career-os                       # current bookmark
npx wrangler d1 time-travel restore career-os --timestamp=2026-01-02T03:04:05Z
```
Restore returns a bookmark for the pre-restore state; keep it so the restore itself can be undone with `--bookmark=<id>`.

**Export a copy first:** `npx wrangler d1 export career-os --remote --output backup.sql` (contains personal data: keep it out of the repo).
**Verify:** `npx wrangler d1 execute career-os --remote --command "SELECT count(*) FROM jobs"` and load the app.
