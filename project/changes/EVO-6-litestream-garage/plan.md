# EVO-6 plan: Litestream to a local Garage S3 for every database

One PR, on a branch from `main` (`feat/EVO-6-litestream-garage`). Docker work uses a throwaway project (`docker compose -p career-os-drill`) with its own volumes. Never run it against the live `career-os` project, and never on ports 8080/8787.

## Steps

1. [x] **Pin versions and confirm Litestream behaviour** (no repo files yet; notes go into the spec's "Changes made during implementation")
   - Pick the current Litestream v0.5.x and Garage v2.x releases. Record tag and multi-arch digest for each.
   - From the **v0.5 (LTX) reference only** (v0.3 pages differ), confirm the key names for: directory entries (`dir`, `pattern`, `recursive`, `watch`), S3 endpoint and path-style, region, sync interval, snapshot interval, retention, the `restore` form for one database (config or replica URL) and `-timestamp`, and how replica object paths are named in directory mode.
   - Confirm the Garage env overrides (`GARAGE_RPC_SECRET`, `GARAGE_ADMIN_TOKEN`), `garage key import`, the single-node layout commands, and whether `/garage status` works as a healthcheck.
   - Verify: in a scratch compose project, `recursive` and `watch` together pick up `users/<new-id>/data.db` created after startup within 1 minute. If not, take the spec's fallback (`scripts/litestream-config.sh`) and say so in the PR.
2. [x] **`--list-dbs --paths`** (`crates/api/src/main.rs`)
   - Add the third column (path relative to the volume) only when `--paths` is given. Keep `backup_urls` as the single source.
   - Add a unit test for the URL-to-relative-path helper (admin, control, user, and a URL outside the volume, which is rejected).
   - Verify: Rust checks. `docker compose -p career-os-drill exec app /app/career-os-api --list-dbs` output is unchanged; with `--paths`, it shows the paths.
3. [x] **Garage service and config** (`docker-compose.yml`, new `deploy/garage/garage.toml`, `.env.example`)
   - Add the `garage` service: pinned image, `garage_meta` and `garage_data` volumes, config mounted `:ro`, secrets from `env_file`, healthcheck, `restart: unless-stopped`, no `ports:`.
   - Add the four placeholders, with their generation commands, to `.env.example`.
   - Verify: `ALLOWED_TAILSCALE_USER=you@example.com docker compose config -q`. `docker compose -p career-os-drill up -d garage` turns healthy.
4. [x] **Bootstrap** (new `scripts/garage-init.sh`)
   - Assign and apply the layout if none is set, create bucket `career-os-litestream` if it's missing, import the key from `.env` if it's missing, and allow read/write on that bucket.
   - Exit non-zero with a clear message if a secret is unset.
   - Verify: run it twice; `garage bucket list` and `garage key list` show one of each. `shellcheck scripts/garage-init.sh`.
5. [x] **Litestream sidecar** (`docker-compose.yml`, new `deploy/litestream/litestream.yml`)
   - Add the `litestream` service: pinned image, `user: "65532:65532"`, `career_os_db` at `/var/lib/career-os`, config `:ro`, `read_only`, `/tmp` tmpfs, `cap_drop: [ALL]`, `no-new-privileges`, `depends_on: garage` (healthy), no ports.
   - The config has two `path:` entries plus the `users/` directory entry, the S3 replica and 14-day retention.
   - `app` gets no new `depends_on`.
   - Verify: `docker compose -p career-os-drill up -d`. Litestream logs show all three kinds of database replicating. `docker compose -p career-os-drill stop garage` leaves `/healthz` 200 and writes working; after `start garage`, Litestream catches up.
6. [x] **Restore drill** (new `scripts/restore-drill.sh`)
   - Implement it as the spec describes: `--list-dbs --paths`, a one-off restore per database into `mktemp -d`, `integrity_check`, a lag limit (`CAREER_OS_DRILL_MAX_LAG_MIN`, default 15), counts printed, non-zero exit on any failure, and the scratch directory cleaned up on exit. Use `CAREER_OS_COMPOSE_PROJECT` (default `career-os`) to pick the project.
   - Verify: `shellcheck`. Against `career-os-drill`: a pass with admin, control and one invited user. Then invite a second user via `POST /api/household/users` with no restart; the drill passes within 1 minute and lists the new user. Remove one replica prefix in Garage; the drill fails and names that database.
7. [x] **Weekly drill launchd example** (new `deploy/launchd/com.career-os.restore-drill.plist.example`; only if question 4 is yes)
   - Model it on the backup plist: placeholders `your-user`, Sundays 04:30, log to `~/Library/Logs/career-os-restore-drill.log`.
   - Verify: `plutil -lint deploy/launchd/*.plist.example` (the existing CI plist lint covers it).
8. [x] **Third-party image scan** (`.github/workflows/ci.yml`; only if question 3 is yes)
   - Add a `docker-thirdparty` job when `docker-compose.yml` changes. It runs Trivy (`HIGH,CRITICAL`, `ignore-unfixed: true`, `exit-code: 1`) on the pinned Garage and Litestream images, using the same pinned `trivy-action` SHA as the other jobs.
   - Add it to the `changes` filter, the `CI Gate` `needs`, and the result loop.
   - Add a comment that the Caddy image joins it in EVO-4.
   - Verify: `actionlint` and `zizmor` pass locally (or in the security job). The job shows up as a `CI Gate` input on the PR.
9. [x] **Real-restore rehearsal** (no files)
   - Against `career-os-drill`: note a timestamp, delete a job, follow the written procedure with `-timestamp`, and confirm the job is back.
   - Verify: the row count before the delete matches after the restore.
10. [x] **Docs** (`docs/architecture.md`, `docs/trust.md`, `project/STATE.md` deploy note)
    - Update the backups lines, add the Restore subsection (drill and real restore), and the trust backups bullet including the shared-VM-disk limit.
    - Deploy note: put the secrets in the live `.env`, run `docker compose -p career-os up -d garage`, then `scripts/garage-init.sh`, then `up -d`, then a first drill.
    - Verify: PII scan (`git status --porcelain` plus a grep over new and untracked files for emails, tailnet host names and real paths). Commit with the noreply identity.

## Verification (report exact output)

- Rust: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`
- Compose: `ALLOWED_TAILSCALE_USER=you@example.com docker compose config -q`
- Scripts: `shellcheck scripts/garage-init.sh scripts/restore-drill.sh scripts/backup-db.sh`
- Drill: `CAREER_OS_COMPOSE_PROJECT=career-os-drill scripts/restore-drill.sh` (pass, then the forced-fail case)
- Web and scanner: not touched. If either is touched, run `cd web && npm run typecheck && npm test && npm run build` or `cd scanner && npm test`.
- CI: `CI Gate` green on the PR.
