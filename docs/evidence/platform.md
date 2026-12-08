# Evidence — the running platform

Measured on the live host (M2 Mac mini, OrbStack), 2026-12-05. Re-run the commands to reproduce.

## Containers

```console
$ docker ps --format '{{.Names}}	{{.Status}}' | grep career
career-os-app-1         Up 26 hours (healthy)
career-os-scanner-1     Up 29 hours (healthy)
career-os-rustical-1    Up 29 hours (healthy)
career-os-litestream-1  Up 29 hours
career-os-garage-1      Up 29 hours (healthy)
```

Five services, four with healthchecks. The scanner has no published port; the app publishes
`127.0.0.1:8080` only.

## Images

```console
$ docker images --format '{{.Repository}}:{{.Tag}}	{{.Size}}'
ghcr.io/yaaf-some/career-os-app:latest       88.1MB
ghcr.io/yaaf-some/career-os-scanner:latest   269MB
ghcr.io/lennart-k/rustical:0.20.1            52.9MB
litestream/litestream                        67.4MB
dxflrs/garage                                92.4MB
```

The app is distroless `cc-debian13:nonroot`, non-root UID 65532, no shell, no package manager. Runtime
hardening: `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges`, digest-pinned base, `SIGTERM`
handling, `--healthcheck` probe.

> Earlier notes in this repo said "~51 MB". The measured image is 88.1 MB. The smaller figure was the
> compressed size of an earlier build; the number here is what `docker images` reports today.

## Backups

```console
$ tail -4 ~/Library/Logs/career-os-backup.log
2026-12-02T01:30:04Z backup ok: .../career-os-20261202T013003Z.db (8953856 bytes, 196 jobs)
2026-12-03T01:30:05Z backup ok: .../career-os-20261203T013004Z.db (9187328 bytes, 196 jobs)
2026-12-04T01:30:04Z backup ok: .../career-os-20261204T013003Z.db (9236480 bytes, 196 jobs)
2026-12-05T01:30:03Z backup ok: .../career-os-20261205T013003Z.db (9256960 bytes, 196 jobs)
```

Nightly at 01:30 by launchd. `VACUUM INTO` out of the distroless container, `PRAGMA integrity_check`
before the file is kept, 14-day retention, mode 700.

Continuous replication: Litestream streams the WAL to a single-node Garage bucket on the compose network
(14-day history, one snapshot a day). With Garage down the app keeps working and Litestream catches up.

Restore drill — run 2026-12-05, from the live system:

```console
$ bash scripts/restore-drill.sh
ok   admin owner: txid 0000000000000389, 9285632 bytes, 196 jobs
2026-12-05T17:36:13Z restore drill ok: 1 databases
```

The drill forces a sync per database, checks Garage holds the newest transaction, restores into a scratch
directory with a one-off Litestream container that never mounts the live volume, and runs
`PRAGMA integrity_check`. A database without a replica fails the drill.

## Scan throughput

From the lean scanner shadow run (2026-11-30), same boards, same machine:

| Scanner | Wall clock | Postings |
|---|---|---|
| Node sidecar | 83 s | 10,970 |
| Rust, in-process | 31 s | 10,970 |

Nothing was found only by Node; no board was lost.
