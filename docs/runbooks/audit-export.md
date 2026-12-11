# Audit export and login alerts

- **Owner:** owner
- **Service / Scope:** the daily audit export to a locked R2 bucket (`worker/src/audit/export.ts`, `infra/audit.tf`), its hash chain check (`GET /api/audit/chain`), and the daily Access login check (`.github/workflows/access-alerts.yml`)
- **Automation Level:** Automated once the token permissions are added
- **Last Drilled:** never
- **Drill Status:** UNVERIFIED (the export and the chain check were run against the real migrations with an in-memory bucket on 2026-12-11; the login check's script is tested with made-up events; neither has run against the live account)

## Purpose

`audit_log` in D1 records every change the app makes, but anyone who can write to D1 (the Worker, a deploy, a cloud session with the deploy token) could also rewrite it. The export copies each closed day to a bucket whose lock refuses any overwrite or delete for 400 days, and chains the files by hash, so an edit to the past shows up as a broken chain instead of passing quietly. The login check reads Cloudflare Access's own log, which the app cannot change, and raises an issue when a login looks unusual.

## What it does

- **Every night at 00:30 UTC** (`AUDIT_CRON`) the Worker writes the UTC day that just closed to `audit/<day>.jsonl` in `career-os-audit`. The first line is a header: `{"format":"career-os-audit/1","day":…,"prev":<previous file's SHA-256>,"rows":…}`; then one JSON line per `audit_log` row, oldest first. A day with no rows still gets a file. The file's own SHA-256 goes in its metadata and in `audit_exports` in D1.
- Before writing, it re-reads the last file and checks its hash. If it no longer matches, it stops and logs `audit_chain_mismatch` with the day, and writes nothing more until someone looks.
- After a gap it catches up 7 days a night. It is not paused by the free-plan meter: it is two R2 calls a day.
- **`GET /api/audit/chain`** re-reads the last 7 files and answers `{ latest, checked, ok, brokenAt }`.
- **Every day at 06:43 UTC** the Access alerts workflow reads the last 24 hours of Access logins with the read-only plan token. It opens (or comments on) one issue labelled `access-alert` when: 3 or more owner logins were refused, the owner logged in from more than 3 addresses, a login used an identity provider the app does not use, or 5 or more service-token requests were refused. The issue holds counts only; the details stay in the Cloudflare dashboard.

## When

- Once, to set it up (Steps 1 to 4).
- When an `access-alert` issue opens.
- When the Worker logs show `audit_chain_mismatch`, or `GET /api/audit/chain` answers `ok: false`.

## Preconditions

- Owner access to the Cloudflare dashboard (API tokens) and to the repository's settings.

## Steps

1. **Token permissions.** In Cloudflare → My Profile → API Tokens, edit:
   - the apply token (environment `infra-apply`): add Account → Workers R2 Storage → Edit, so OpenTofu can make the bucket and its lock;
   - the plan token (environment `infra-plan`): add Account → Workers R2 Storage → Read (so plans can read the bucket) and Account → Access: Audit Logs → Read (for the login check).
2. **Labels.** Create the `access-alert` label in the repository (Issues → Labels).
3. **Merge and approve the Release.** The Infra job makes the bucket and the lock before the Deploy job ships the Worker with its new binding and fourth Cron. If the deploy refuses the R2 binding, add Workers R2 Storage → Read to the deploy token and re-run the Release.
4. **Optional thresholds.** Repository variables `ACCESS_ALERT_DENIED` (default 3), `ACCESS_ALERT_IPS` (3), `ACCESS_ALERT_TOKEN_DENIED` (5) and `ACCESS_IDPS` (`onetimepin`; comma-separated).

## Verify

- The morning after the deploy: `GET /api/audit/chain` answers `ok: true` with `latest.day` set to yesterday. The bucket's Settings tab shows the rule `audit-400-days` on `audit/`.
- Run Access alerts by hand from the Actions tab. It prints a table of counts and "Nothing unusual" (or opens the issue).
- To check a file yourself: download it from the bucket, run `shasum -a 256` on it, compare with the next file's `prev`.

## If a login was not you

1. Cloudflare → Zero Trust → Logs → Access: find the login (time, address, country).
2. Zero Trust → My Team → Users: revoke the owner's sessions. Revoke and re-issue any service token that was refused many times (`docs/runbooks/secrets.md`).
3. Note what happened on the issue and close it.

## If the chain is broken

1. Do not delete anything: the lock will refuse it anyway, and the broken file is the evidence.
2. Compare the day's file with `SELECT * FROM audit_log WHERE created_at LIKE '<day>%' ORDER BY created_at, id`. A row that differs was changed in D1 after the export.
3. To restart the chain after you have recorded what happened: `DELETE FROM audit_exports` (through the operator or a D1 console) and let the next night start a new chain after the last exported day. The old files stay in the bucket.

## Rollback

- Remove the fourth Cron and the `r2_buckets` binding from `worker/wrangler.jsonc` and redeploy: the export stops. The bucket and its files stay; the lock cannot be lifted early for files already written unless the rule is removed, which only the apply token can do.
- Disable the Access alerts workflow from the Actions tab.
