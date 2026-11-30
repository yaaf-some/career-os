# EVO-6: Litestream to a local Garage S3 for every database

**Status:** Approved (2026-11-29; owner accepted every proposed answer)
**Linear:** JOB-13 (the Linear issue; not related to the old local folder `project/changes/JOB-13-fix-basics`)
**Track:** B (backups). Depends on EVO-2.
**Source blueprint:** `docs/specs/01-architecture-edge.md` (Database DR row, phase 2, `litestream.yml` skeleton). `project/evolution.md` overrides it: the target is a self-hosted Garage in compose, not Cloudflare R2.

## Problem

Today the only copy of the data is the nightly snapshot. If a bad migration, a bug or a mistaken delete hits a database at 18:00, the newest good copy is from 03:30. That loses up to a day of triage, notes and outside-write logs. There is also no restore drill: nobody has checked that a backup restores.

## Already covered (no work)

| Item | Where it already is |
|---|---|
| SQLite in WAL mode, `synchronous=NORMAL`, `busy_timeout` 5 s | `crates/api/src/db.rs` `open_pool` |
| A list of every database: `<id>\t<control\|admin\|user>` | `career-os-api --list-dbs` (`main.rs` `list_dbs`, `backup_urls`) |
| Consistent snapshot out of the distroless image | `--backup-stdout --db <id>` (`VACUUM INTO`, `db.rs` `backup_into`) |
| Nightly snapshots, `integrity_check`, 14 days kept, launchd | `scripts/backup-db.sh`, `deploy/launchd/com.career-os.backup.plist.example`. **Stays unchanged.** |
| Distroless, multi-arch, SBOM, Trivy gate for our two images | `Dockerfile`, `release-images.yml`, `ci.yml` `docker-app` / `docker-scanner` |
| Database layout in the `career_os_db` volume | `/var/lib/career-os/career-os.db` (admin), `career-os-control.db` (control), `users/<uuid>/data.db` (each household user, created by `users.rs` on invite) |

## Goals

- **Garage service** in `docker-compose.yml`: one node, replication factor 1, its own `garage_meta` and `garage_data` named volumes, no host ports (S3 `3900`, RPC `3901` and admin `3903` reachable on the compose network only). Pinned by tag and digest.
- **Litestream sidecar** (`litestream` service), pinned by tag and digest. It mounts `career_os_db` read-write at the same path as the app and replicates continuously to a `career-os-litestream` bucket in Garage. The config in `deploy/litestream/litestream.yml` names two files (`career-os.db`, `career-os-control.db`) and one directory entry for `users/`: `pattern: data.db`, `recursive: true`, `watch: true`.
- **New household users are picked up without a restart.** When the admin invites someone, `users.rs` creates `users/<id>/data.db`, and the watcher starts replicating it within seconds.
- **Bootstrap script** `scripts/garage-init.sh`, idempotent: assigns the single-node layout, creates the bucket, imports the Litestream key from `.env` (`garage key import`), and grants it read/write on that bucket only. It runs through `docker compose exec garage /garage ...`.
- **Restore drill** `scripts/restore-drill.sh`: for every database in `--list-dbs`, restore its replica into a scratch directory on the host and check that it restores, passes `PRAGMA integrity_check`, and is recent enough. It never touches the live volume. A missing replica fails the drill, so a household user who wasn't picked up shows up here.
- **Written restore procedure** for a real recovery: all databases, or one database, to the latest point or to a timestamp.
- **Caddy image in the Trivy gate:** there is no Caddy image yet (EVO-4 builds it). This change only leaves a note in `ci.yml` and the EVO-4 entry. See question 3 for the Garage and Litestream images.

## Non-Goals

- **Off-host or offsite copies.** Garage runs on the same Mac mini, and its volumes sit in the same Docker Desktop VM disk as the live data. A Docker Desktop reset or "Clean / Purge data", or a broken VM disk, loses the live databases and every replica together. Litestream here covers bad migrations, corruption and mistaken deletes, with point-in-time recovery. It does not cover losing the disk or the VM. The nightly snapshots in `~/Backups/career-os/` are on the macOS disk, outside the VM, and stay the escape hatch. See question 1.
- Replacing or changing `scripts/backup-db.sh` or its launchd job.
- Bind-mounting Garage or the database to a macOS folder. File locking and `mmap` over Docker Desktop file sharing is the same risk for Garage's metadata store as for SQLite's `-shm`.
- Litestream as an app dependency. `app` does not `depends_on` `litestream` or `garage`, so a backup outage never stops the app.
- Garage web UI, Garage admin API exposure, metrics dashboards, Postgres.

## Owner questions

1. **Shared fate:** the owner said a local Garage is fine. Keep named volumes in the Docker Desktop VM, state the limit in `docs/trust.md`, and rely on the nightly snapshots for loss of the disk or the VM? (Proposed: yes. Moving Garage to another machine later only changes the endpoint and keys in `.env`.)
2. **Retention:** keep 14 days of point-in-time history in Garage (to match the nightly snapshots), with a daily Litestream snapshot? (Proposed: yes.)
3. **Scanning third-party images:** add a small CI job that runs Trivy (`HIGH,CRITICAL`, `ignore-unfixed`) on the pinned Garage and Litestream images whenever `docker-compose.yml` changes, and add it to the `CI Gate`? (Proposed: yes. A fixable CVE fails it and the fix is a digest bump. Caddy joins the same job in EVO-4.)
4. **Weekly drill:** run `restore-drill.sh` weekly through a second launchd example (`com.career-os.restore-drill`), logging to `~/Library/Logs`? (Proposed: yes, Sundays 04:30, after the nightly snapshot. No alerting beyond the log and a non-zero exit.)

## Design

**Why a sidecar works with the distroless app.** The app image has no shell and doesn't need one. Litestream runs in its own container and reads the same named volume. On Docker Desktop, a named volume lives in the Linux VM, so both containers use one kernel. SQLite's POSIX locks and the shared `-shm` memory map work across them as they would between two processes on one host. Litestream keeps a long read transaction on each database, so the app can't checkpoint past frames it hasn't copied, and it runs its own checkpoints. The app opens databases with the default PASSIVE auto-checkpoint and never forces a `TRUNCATE`/`RESTART` checkpoint (checked: no `wal_checkpoint` in `crates/`). That is the mode Litestream supports. Litestream's brief checkpoint write lock is well inside the app's 5 s `busy_timeout`. `VACUUM INTO` (nightly snapshot) is a plain reader and is unaffected.

**Sidecar hardening** (same as `app` and `scanner`): `user: "65532:65532"`, the app's UID, so the `-shm`/`-wal` files and Litestream's metadata directories (`.<name>-litestream`, created next to each database) stay owned by the app user. Also `read_only: true` with a `/tmp` tmpfs, `cap_drop: [ALL]`, and `no-new-privileges`. `depends_on: garage` (healthy). No ports.

**Litestream config** (`deploy/litestream/litestream.yml`, mounted read-only). The v0.5 (LTX) reference is checked for every key in plan step 1.
- Two `path:` entries for `career-os.db` and `career-os-control.db`, and one `dir: /var/lib/career-os/users` entry with `pattern: data.db`, `recursive: true`, `watch: true`. Nothing else in the volume root is picked up. Litestream switches any database it replicates to WAL mode, so a stray `.db` must never be matched.
- One S3 replica: `endpoint: http://garage:3900`, region `garage`, path-style addressing, bucket `career-os-litestream`, credentials from `LITESTREAM_ACCESS_KEY_ID` / `LITESTREAM_SECRET_ACCESS_KEY`.
- A short sync interval (seconds), a daily snapshot, and 14-day retention (question 2).
- **Fallback if the watcher doesn't pass step 1:** `garage-init.sh` gets a sibling, `scripts/litestream-config.sh`. It regenerates explicit `path:` entries from `--list-dbs --paths` and restarts the sidecar. The household invite flow then says "run it after inviting". The drill catches a forgotten run.

**`--list-dbs --paths`** (small Rust change in `main.rs`): it adds a third column with the database file's path relative to the volume (`career-os.db`, `career-os-control.db`, `users/<id>/data.db`). Plain `--list-dbs` output stays byte-for-byte the same, because `backup-db.sh` reads two fields per line. With the paths, the drill doesn't hard-code the layout.

**Garage** (`deploy/garage/garage.toml`, mounted read-only): `replication_factor = 1`, sqlite or lmdb metadata (whichever the pinned version recommends for one node), `s3_api.s3_region = "garage"`. `rpc_secret` and `admin_token` come from `.env` through Garage's `GARAGE_RPC_SECRET` / `GARAGE_ADMIN_TOKEN` variables, never from the file. The healthcheck uses the binary itself (`/garage status`), since the image has no shell.

**Secrets** (all new, in `.env` only, placeholders in `.env.example`): `GARAGE_RPC_SECRET` (`openssl rand -hex 32`), `GARAGE_ADMIN_TOKEN`, `LITESTREAM_ACCESS_KEY_ID` (`GK` + 24 hex), `LITESTREAM_SECRET_ACCESS_KEY` (64 hex). The key can reach only the one bucket. All of it stays inside the tailnet host; nothing is published.

**Restore drill** (`scripts/restore-drill.sh`, bash, host needs only `docker` and `sqlite3`, like `backup-db.sh`):
1. Read `docker compose exec app /app/career-os-api --list-dbs --paths`, using the same id check as `backup-db.sh`.
2. For each database, run a one-off `docker compose run --rm --no-deps` of the Litestream image, with a fresh scratch directory (`mktemp -d`) bind-mounted. Restore that database's replica into it.
3. Check: the replica exists, `PRAGMA integrity_check` is `ok`, and the newest restorable point is younger than `CAREER_OS_DRILL_MAX_LAG_MIN` (default 15). For `admin` and `user` databases, also print `jobs` counts next to a live `--backup-stdout` snapshot's (printed only, not compared, since writes can land between the two).
4. Print one line per database and exit non-zero if any database fails. Delete the scratch directory on exit (`umask 077`).

**Real restore** (documented in `docs/architecture.md`, not scripted):
1. `docker compose stop app litestream`.
2. For each database being restored, remove its `-wal`, `-shm` and `.<name>-litestream` metadata directory.
3. Restore into the volume with a one-off Litestream container (`-timestamp` for point-in-time).
4. Check `integrity_check`, then `docker compose start litestream app`.

The pre-restore nightly snapshot is the fallback.

## Acceptance Criteria

- [x] `ALLOWED_TAILSCALE_USER=you@example.com docker compose config -q` passes. `garage` and `litestream` publish no host ports. `app` has no `depends_on` on either.
- [x] `scripts/garage-init.sh` run twice succeeds both times and leaves one bucket and one key, with access to that bucket only.
- [x] After a write in the app, the drill restores the admin, control and every user database with `integrity_check` = `ok` and a lag under the limit.
- [x] Inviting a new household user while the stack runs: within 1 minute, with no restart, the drill lists and restores that user's database. (Or, on the fallback path, after `litestream-config.sh`.)
- [x] The drill fails (non-zero exit, names the database) when a replica is missing or the lag is over the limit.
- [x] `--list-dbs` output is unchanged. `--list-dbs --paths` adds the relative path. `scripts/backup-db.sh` still runs and produces the same files.
- [x] Stopping `garage` leaves the app healthy and writable. Litestream catches up when Garage returns.
- [x] A point-in-time restore following the written procedure brings back a row deleted after the chosen timestamp (manual, on a test copy of the stack with `-p career-os-drill`).
- [x] (If question 3 is yes) the third-party Trivy job runs on compose changes and is in the `CI Gate` loop. `ci.yml` has a note that the Caddy image joins it in EVO-4.
- [x] Full Rust checks pass, and `CI Gate` is green (PR #63).

## Changes made during implementation (2026-11-29)

- **Pins:** Litestream `0.5.18-scratch` (newest release) and Garage `v2.5.0` (v2.6.0 was 5 days old), each by tag and multi-arch digest.
- **The watcher works as hoped.** With `recursive` and `watch` together, a household user invited while the stack ran was replicating 0.3 s later, with no restart. No fallback script was needed. In directory mode the replica path is the path under `users/`, so every replica sits at the database's path inside the volume.
- **`users/` is created at start-up** (`Registry::open`). Litestream refuses to start when a watched directory is missing, and it was missing until the first invite. `litestream` also waits for `app` to be healthy on a fresh deploy.
- **Freshness is checked by transaction id, not age.** An idle database has old files, so a lag in minutes would fail falsely. The drill asks the running sidecar to sync (`litestream sync -wait` over a control socket on its tmpfs) and checks that Garage holds that transaction. `CAREER_OS_DRILL_MAX_LAG_MIN` was dropped.
- **The drill restores by replica URL** (`s3://career-os-litestream/<path>?endpoint=...`). A one-off container without the volume can't resolve directory databases from the config. The one-off sees only Garage and the scratch directory.
- **No Garage admin token.** The admin API isn't enabled; the CLI works over RPC. So there are three secrets, not four.
- **Garage runs as root, with `cap_drop: [ALL]`,** as its image ships (its volumes are root-owned). Only Litestream needs the app's UID.
- **Real restore:** `restore -force` replaces the file and its `-wal`/`-shm`, then `litestream reset` drops the stale local state. Rehearsed: a job deleted after the timestamp came back.
- **Litestream has 2 fixable HIGH CVEs** in Go dependencies: go-jose JWK DoS and x/net/html DoS. Neither code path is used here. `deploy/trivy/litestream.trivyignore` ignores them until 2027-01-31, so the gate fails again after that unless the digest is bumped. Trivy finds no packages in the static Garage binary.

## Docs Impact

- `docs/architecture.md`: the backups lines (`--list-dbs --paths`; Litestream and Garage alongside the nightly snapshots), a "Restore" subsection with the drill and the real restore steps, and the compose services list.
- `docs/trust.md` backups bullet: Garage holds the same data as the snapshots, including encrypted Google tokens and profile text. The S3 key and Garage secrets live only in `.env`. Garage shares the Docker VM disk with the live data, so it is not an offsite copy.
- `.env.example`: the four placeholders with the commands that generate them.
- `project/evolution.md`: tick EVO-6 at archive. `project/STATE.md`: deploy steps (`garage-init.sh`, then `up -d`).
