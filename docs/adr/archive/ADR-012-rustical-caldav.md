# ADR-012: RustiCal replaces Radicale as the CalDAV server

- **Status:** Accepted (2026-12-02, EVO-31). Supersedes the server choice in [ADR-010](ADR-010-radicale-caldav.md); everything else in ADR-010 (separate `VEVENT` and `VTODO` collections, the sync rules, untrusted-data handling) stands. See `project/changes/EVO-31-rustical-caldav/spec.md`.

## Context

Radicale's pinned image is Alpine plus Python. Its BusyBox failed the third-party Trivy scan on 2026-12-02 and needed an expiring allow-list entry; every finding in an image we do not control is ours to chase. The owner asked for a pure-Rust option.

We looked at embedding a CalDAV server in the app. `dav-server` 0.12.0's CalDAV layer is a skeleton (its `calendar-query` only checks for `BEGIN:VEVENT` and ignores time ranges, any other REPORT such as `sync-collection` is a 400, no `getctag`). `mailrs-dav` 2.0.0 is `VEVENT`-only with about 1,700 downloads. Either would make us write and own the CalDAV server and Apple's quirks inside the process that holds all data and keys, and the iPhone's Calendar and Reminders clients are strict.

## Decision

Run **RustiCal** (`ghcr.io/lennart-k/rustical`, v0.20.1, AGPL-3.0) as a separate container in place of Radicale.

* It is one static Rust binary in a `FROM scratch` image: no shell, no BusyBox, nothing for a base-image scan to find. Its README lists Apple Calendar as a tested client, an open-source issue shows iOS Reminders in use on it, and it supports `sync-collection`, `getctag` and Apple profiles.
* We checked on 2026-12-02 (arm64, OrbStack, throwaway container) that it runs `read_only` with `cap_drop: [ALL]`; `/.well-known/caldav` redirects; Basic auth with a principal id and an app token works and a wrong one is 401; `MKCALENDAR` makes separate `VEVENT` and `VTODO` collections; `PUT` with `If-None-Match: *`, ETags, `getctag`, `sync-token`, `sync-collection`, `calendar-query` with a time range, `VALARM`, and a wrong `If-Match` (412) behave. One difference: it accepts a `VTODO` in a `VEVENT` collection; we never write one.
* **Credentials.** RustiCal keeps its own users and tokens, made with its CLI. `scripts/rustical-init.sh` makes a user without a password and an app token, and hands both to the app on stdin (`career-os-api --set-caldav`); the app seals the token. Nothing goes in `.env` or on a command line. Re-running rotates the token.
* **Paths.** The app's base address is `http://rustical:4000/caldav/principal` (collections stay `/<user>/interviews/` and `/<user>/followups/` below it); the Apple profile uses RustiCal's compatibility root `/caldav-compat/principal/<user>/`.
* **Switching servers is safe.** The sync stores a fingerprint of the server; when it changes it forgets hrefs, etags and ctags and queues every synced row to be pushed again, so the first pull cannot read "gone from the server" as "deleted".
* **Licence.** AGPL-3.0 applies to RustiCal's own code. We run the unmodified published image as a separate service and ship none of its code, so it does not reach this repository.
* **Removed:** the Radicale image and config, `scripts/radicale-init.sh`, the htpasswd/`radicale_auth` volume code, the `bcrypt` dependency, the provision-from-phone route, the Radicale Trivy ignore file. The `RADICALE_*` setting names stay so saved settings keep working.

## Consequences

**Positive:** no recurring base-image findings for the calendar server; a distroless image; `sync-collection` and `getctag` available if Apple needs them; fewer moving parts in the app (no password file, no hashing).

**Trade-offs and risks**

* Calendar and Reminders against our own data are unproven until the owner's iPhone and Mac try it; the evidence so far is the README, an issue, and checks with `curl`. The old Radicale data volume is kept for one release as a fallback.
* RustiCal is 0.x ("rough edges" in its own README). It is pinned by digest, and upgrades go through the local gate and Trivy.
* The container runs as root with no capabilities because a scratch image cannot `chown` a fresh volume; the root filesystem is read-only and the port is loopback only.
* Setting up the login needs one command on the Mac, because a phone cannot start containers; the wizard shows it.
* Trivy has little to scan in a static Rust binary without package metadata, so a clean scan says less than it does for Radicale. `cargo audit` does not cover third-party binaries.
