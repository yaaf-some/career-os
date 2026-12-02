# EVO-31 · Replace Radicale with RustiCal

**Status:** Approved (owner, 2026-12-02: "Just use RustiCal if it's already proven"). Replaces the first draft of this change (embed a CalDAV server in the app), which research ruled out.
**Linear:** to be created.

## Problem and facts

* Radicale's pinned image is Alpine plus Python; its BusyBox failed the third-party Trivy scan on 2026-12-02 and we allow-listed it with an expiry. Every such finding in an image we do not control is ours to chase.
* **Embedding a server in the app was ruled out.** `dav-server` 0.12.0's CalDAV layer is a skeleton (its `calendar-query` only looks for `BEGIN:VEVENT`, ignores time ranges, answers 400 to any other REPORT such as `sync-collection`, has no `getctag`). `mailrs-dav` 2.0.0 is VEVENT-only with about 1,700 downloads. Either would make us write and own the CalDAV server and Apple's quirks, inside the process that holds all data and keys.
* **RustiCal** (`ghcr.io/lennart-k/rustical`, v0.20.1, AGPL-3.0, active, 600 stars) is a Rust CalDAV/CardDAV server whose image is `FROM scratch` (one static binary, no shell, no BusyBox). Its README lists Apple Calendar as a tested client; an open-source issue shows iOS 26.4 Reminders in use on it. It stores everything in one SQLite file and generates Apple profiles itself.
* **Checked here (2026-12-02, arm64, OrbStack, throwaway container):** it runs `--read-only`, `cap_drop: ALL`, no-new-privileges; `/.well-known/caldav` redirects; Basic auth with a principal id and an app token works and a wrong one is 401; `MKCALENDAR` makes separate `VEVENT` and `VTODO` collections; `PUT` with `If-None-Match: *`, ETags, `getctag`, `sync-token`, `REPORT sync-collection`, `calendar-query` with a time range, `VALARM` round trip, and a wrong `If-Match` returning 412 all behave. One difference: it accepts a `VTODO` PUT into a `VEVENT` collection (Radicale may not); we never do that.

## Goal

Same calendar and reminders behaviour for the owner, with a distroless server we do not have to patch, the Radicale image and its allow-list gone.

## Non-goals

* No change to the sync engine's rules, to `ics.rs`, or to what the app shows. No CardDAV, no sharing, no OIDC. The API and setting names (`RADICALE_*`) stay for compatibility.
* No embedding, no fork of RustiCal. AGPL-3.0: we run the unmodified published image as a separate container and ship none of its code, so the licence does not reach this repository. Say so in ADR-012.

## Design

* **Service.** `rustical` replaces `radicale` in `docker-compose.yml`: image pinned by digest, `read_only`, `cap_drop: [ALL]`, `no-new-privileges`, a `rustical_data` volume at `/var/lib/rustical`, loopback host port `127.0.0.1:${RADICALE_HOST_PORT:-5232}:4000`, healthcheck `rustical health`. It runs as root with no capabilities because a scratch image cannot `chown` a fresh volume; that is the same posture as the app image has no shell either. Web login for RustiCal's own UI is off (`RUSTICAL_FRONTEND__ENABLED=false`) because the owner never needs it.
* **Paths.** The app's base URL becomes `http://rustical:4000/caldav/principal`; collections stay `/<user>/interviews/` and `/<user>/followups/` below it. The client learns to keep the base URL's path prefix when it compares hrefs. Apple clients use `/caldav-compat/principal/<user>/` (the vendor's advice for Apple Calendar), set in the generated profile.
* **Credentials.** RustiCal's users and app tokens live in its own database and are made with its CLI. `scripts/rustical-init.sh` (replaces `radicale-init.sh`) runs on the Mac: creates the principal (no password: app token only), makes one app token, and hands `username` + token straight into the app with `docker compose exec -T app career-os-api --set-caldav` (reads stdin, seals the token into `integration_config` with the app's own key). Nothing is written to `.env` or to the phone, and re-running rotates the token. The wizard's Calendar step shows the command and the Mac `tailscale serve` command, then offers the profile download once the app reports it is configured. The passkey is still required to download the profile (it carries the token). The `radicale_auth` volume, bcrypt, htpasswd and the provision-from-phone route go away.
* **Existing data.** A server change must never prune local rows. On start the sync stores a fingerprint of the server (base URL and user). When it differs from the stored one, or none is stored but rows carry CalDAV hrefs, the sync clears hrefs, etags and ctag cursors and marks synced rows `pending_push`, so the next run re-pushes everything to the new server and the first pull cannot see "remote deleted". The old `radicale_data` volume is kept for one release as a fallback, then removed by hand.
* **Supply chain (rule 7).** Adds the RustiCal image (AGPL-3.0, maintained, digest-pinned, Trivy-scanned in `docker-thirdparty`); removes the Radicale image, `bcrypt`, `deploy/radicale/`, the Radicale Trivy ignore file and `radicale-init.sh`. The PR says what and why.

## Risks

1. **Apple Calendar and Reminders on our own data are unproven until the owner's iPhone and Mac try it.** The README and an issue are evidence, not a test. Mitigation: automated checks with our own client first, an iPhone/Mac checklist before the live deploy, and Radicale stays in git history and in its volume for rollback.
2. **Young project (0.x, "rough edges" in its README).** Pinned by digest; upgrades go through the gate.
3. **Root in the container.** No capabilities, read-only root filesystem, loopback port, no shell in the image; weaker than a non-root user but the image cannot do better with a fresh volume.

## Acceptance criteria

* `docker compose up` brings up `rustical` healthy; `scripts/rustical-init.sh` is idempotent and prints no secret.
* The app's CalDAV client creates both collections, round-trips an interview (with `VALARM`) and a follow-up, handles 412, lists etags, and pulls a change made by a second client, against the real RustiCal image in a throwaway compose project.
* Switching server never deletes a local event or follow-up (test with a fingerprint change).
* The profile installs on the owner's iPhone and Mac; interviews show in Calendar and follow-ups in Reminders; edit, complete and delete on the phone reach the app and back (owner checklist).
* `cargo audit`, Trivy and the local gate are green; no Radicale reference remains outside ADRs and archived changes.

## Docs impact

ADR-012 (supersedes ADR-010's server choice), `docs/trust.md`, `docs/architecture.md`, README calendar section, `.env.example`, `project/STATE.md`.
