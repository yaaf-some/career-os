# Runbook: SQLite Backup and Restore Drill (`career-os`)

- **Owner:** `@cody` / host operator
- **Service / Scope:** `career-os` SQLite WAL database (`career_os_db` volume -> `/var/lib/career-os/career-os.db`), `scripts/backup-db.sh`, `scripts/restore-drill.sh`, Litestream + Garage (`career-os-litestream`)
- **Automation Level:** Semi-automated (nightly `com.career-os.backup` at 03:30, weekly `com.career-os.restore-drill` Sundays 04:30, continuous Litestream replication)
- **Last Drilled:** 2026-12-08 (Litestream/Garage restore drill and nightly `.db` scratch restore both executed and passed)
- **Drill Status:** PARTIAL (backup inspection, Litestream restore drill, and nightly scratch restore VERIFIED; destructive live-volume overwrite restore UNVERIFIED)

## Purpose

Create consistent SQLite backups (`VACUUM INTO` with 14-day retention), verify Litestream/Garage and nightly snapshot restorability in an isolated scratch directory, and restore the live database in an emergency.

## Trigger

- Scheduled: `com.career-os.backup` (daily 03:30) or `com.career-os.restore-drill` (Sundays 04:30).
- Incident: `restore-drill` logs `FAIL`, DB corruption (`PRAGMA integrity_check` != `ok`), or failed migration rollback.

## Preconditions & Access

- Host shell with OrbStack running (`career-os-app-1`, `career-os-litestream-1`, `career-os-garage-1` up).
- `sqlite3` installed on host (`/usr/bin/sqlite3`).
- `.env` in repo root with `LITESTREAM_ACCESS_KEY_ID` and `LITESTREAM_SECRET_ACCESS_KEY` (for Litestream/Garage commands).
- For decrypting sealed `integration_config` rows after a full host loss, `${DATA_DIR}/secrets.key` (or `SECRETS_KEY`) is also required.

## Procedure

### Step 1: Take or verify a nightly `VACUUM INTO` snapshot

```bash
bash scripts/backup-db.sh
ls -lh ~/Backups/career-os/career-os-*.db | tail -n 5
```

- What `scripts/backup-db.sh` does: streams `docker exec career-os-app-1 /app/career-os-api --backup-stdout` (`VACUUM INTO`), runs `PRAGMA integrity_check;`, logs job count, and prunes files older than `CAREER_OS_BACKUP_KEEP_DAYS` (default `14`).
- **Expected output:** `backup ok: .../career-os-<stamp>.db (<bytes>, <N> jobs)`.
- **Status:** VERIFIED (existing nightly snapshots verified on disk; latest `career-os-20261208T013004Z.db` present)

### Step 2: Run the automated Litestream + Garage scratch restore drill

```bash
bash scripts/restore-drill.sh
```

- Never mounts the live `career_os_db` volume: triggers a `litestream sync`, verifies Garage holds the newest `txid`, restores into a fresh `mktemp -d` directory via a one-off container, and runs `PRAGMA integrity_check;`.
- **Expected output:** `ok   admin owner: txid <hex>, <bytes>, <N> jobs` and `restore drill ok: 1 databases`.
- **Status:** VERIFIED (executed 2026-12-08)

### Step 3: Verify a nightly `.db` snapshot in an isolated scratch directory

```bash
DRILL_DIR=$(mktemp -d "${TMPDIR:-/tmp}/sqlite-drill.XXXXXX")
LATEST=$(ls -t ~/Backups/career-os/career-os-*.db | head -n 1)
cp "$LATEST" "$DRILL_DIR/career-os-restored.db"
sqlite3 "$DRILL_DIR/career-os-restored.db" 'PRAGMA integrity_check;'
sqlite3 "$DRILL_DIR/career-os-restored.db" 'SELECT COUNT(*) FROM jobs;'
rm "$DRILL_DIR/career-os-restored.db" && rmdir "$DRILL_DIR"
```

- **Expected output:** `ok` followed by the integer job count.
- **Status:** VERIFIED (executed 2026-12-08)

### Step 4: Emergency live-volume restore from Litestream (`[UNVERIFIED]`)

Take a safety copy (`bash scripts/backup-db.sh`) first if `app` is still readable, then:

```bash
docker compose -p career-os stop app litestream
docker compose -p career-os run --rm --no-deps -T litestream restore -force -o /var/lib/career-os/career-os.db /var/lib/career-os/career-os.db
docker compose -p career-os run --rm --no-deps -T litestream reset /var/lib/career-os/career-os.db
docker compose -p career-os start app litestream
bash scripts/restore-drill.sh
```

- Add `-timestamp 2026-01-02T03:04:05Z` to `restore` for point-in-time recovery. If the DB file is missing, pass the replica URL `s3://career-os-litestream/career-os.db?endpoint=http://garage:3900&region=garage&forcePathStyle=true` as the last argument.
- **Expected output:** `app` and `litestream` start healthy and `scripts/restore-drill.sh` exits `0`.
- **Status:** UNVERIFIED (destructive live-volume overwrite not executed)

## Verification

```bash
bash scripts/restore-drill.sh
curl -fsS http://127.0.0.1:8080/readyz
```

## Rollback / Abort Path

- If `scripts/restore-drill.sh` fails, **do not** run `litestream restore -force` against the live volume; instead fall back to the newest verified `~/Backups/career-os/career-os-*.db` snapshot (Step 3) before touching `career_os_db`.

## Escalation

- If both Garage/Litestream and local nightly snapshots fail `PRAGMA integrity_check;`, stop `app` (`docker compose -p career-os stop app`) to prevent further writes and notify `@hermes` / owner immediately.

## Drill Log

### 2026-12-08 — Litestream/Garage drill + nightly snapshot scratch restore

```text
$ bash scripts/restore-drill.sh
ok   admin owner: txid 000000000000061d, 16764928 bytes, 201 jobs
2026-12-08T08:09:31Z restore drill ok: 1 databases

$ sqlite3 "$DRILL_DIR/career-os-restored.db" 'PRAGMA integrity_check;'
ok
$ sqlite3 "$DRILL_DIR/career-os-restored.db" 'SELECT COUNT(*) FROM jobs;'
201
scratch nightly restore drill ok
```
