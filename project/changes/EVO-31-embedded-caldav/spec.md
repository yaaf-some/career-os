# EVO-31 · Serve CalDAV from the app (replace Radicale)

**Status:** Proposed (2026-12-02). Owner asked why not a pure-Rust server instead of another image, then approved writing this proposal. Approving this spec approves the **spike only** (S1–S2); the cutover (P1+) is a second approval after the owner's iPhone test.
**Linear:** to be created.

## Problem and facts

* Today the app keeps interviews and follow-ups in SQLite and **copies** them to Radicale (ADR-010): a CalDAV client (`integrations/caldav/mod.rs`, `xml.rs`: ~1,000 lines), a bidirectional sync engine (`sync/caldav.rs`: ~1,650 lines), pending-push/pending-delete states, ctag cursors, a conflict policy, a second container with its own volume, login file, init script and Trivy ignore list.
* Radicale's Alpine base made the third-party image scan fail on a BusyBox CVE (2026-12-02); we allow-listed it with an expiry. Every such finding in an image we do not control is ours to chase.
* `dav-server` 0.12.0 (crates.io, Apache-2.0, released 2026-11-09, ~780k downloads, features `caldav` and `carddav`) is a maintained WebDAV handler for hyper/axum with a pluggable `DavFileSystem`. I read its source: it has `MKCALENDAR`, `REPORT calendar-query` and `calendar-multiget`, `calendar-home-set`, `supported-calendar-component-set`, `current-user-principal`, and etags. It has **no `getctag`, no `sync-collection`/sync-token, and no `/.well-known/caldav`**. Apple clients work without them (they fall back to etag listing), but slower.
* We already own the hard data-format code: `integrations/caldav/ics.rs` renders and parses `VEVENT`/`VTODO`/`VALARM` and is reused unchanged.

## Goal

One copy of the data. Apple Calendar and Reminders talk to the app directly; a phone edit writes the same SQLite rows the app reads. No second container, no sync engine, no conflicts, and Litestream already backs the data up.

## Non-goals

* No CardDAV, no sharing, no multi-user (single owner, ADR-010 trust model unchanged).
* No change to what the owner sees in the app (interview and follow-up screens, alarms, push).
* Not replacing Radicale until the spike passes on a real iPhone.

## Design

* **Listener.** A second axum listener in the app (`CALDAV_BIND`, default `0.0.0.0:5232` in the container, host-mapped to loopback as today; `tailscale serve --bg --https=5232` unchanged, so the existing profile and URL keep working). It is **not** behind tailnet-identity middleware, because Apple Calendar cannot present a passkey or a Tailscale header; it is HTTP Basic against the one calendar password (a bcrypt hash in `integration_config`, already made by the provision route), with per-source failure throttling and `Cache-Control: no-store`. Only the `/.well-known/caldav`, principal, and the two collections exist; every other path is 404.
* **Storage.** A custom `DavFileSystem` over SQLite. `/<user>/interviews/<uid>.ics` and `/<user>/followups/<uid>.ics` are rendered on read from `calendar_events` and `caldav_todos` with `ics::render_*`; a `PUT` parses with `ics::parse_*` and upserts; `DELETE` removes. Etag = hash of the rendered body (stable, no extra column). Collection ctag = max `updated_at` hash, advertised through `DavProp` so Apple's cheap change check works; `sync-collection` only if the spike shows it matters.
* **Untrusted data.** Everything a phone sends is untrusted plain text, as in ADR-010 (`SUMMARY`/`DESCRIPTION`/`LOCATION` never reach HTML or an AI prompt). Request bodies are size-capped and XML is parsed with DTDs refused (the crate uses `xmltree`; the spike must prove external entities are off).
* **Rollout safety.** The embedded server ships **off by default** (`CALDAV_SERVER=radicale|embedded`). Merging the spike changes nothing live. Cutover flips the flag after a backup and an iPhone test, and keeps Radicale one release as a fallback.
* **Removed at cutover:** the Radicale service, `radicale_data` volume, `deploy/radicale/`, `scripts/radicale-init.sh`, `radicale.trivyignore`, the CalDAV client and sync engine, `pending_push`/`pending_delete`, the `radicale_auth` volume. `docker-compose.yml` change = **owner review**.
* **Supply chain (rule 7).** Adds `dav-server` (Apache-2.0, maintained, pinned, `cargo audit` gate). Removes `reqwest`-based CalDAV client code and the third-party image from Trivy scope.

## Risks

1. **iOS compatibility is unproven.** The crate's CalDAV is young; Apple's client is strict about discovery and `REPORT` shapes. Mitigation: the spike's go/no-go is a real iPhone and Mac, and the fallback is simply Radicale as today.
2. **A new unauthenticated-from-the-tailnet-identity surface.** It is reachable only over the tailnet, Basic auth with a 192-bit random password, throttled. Same exposure as Radicale today, but now inside the app process: a parser bug would be in the app, not a sidecar. Mitigation: the listener runs in the same container but takes only the minimum routes; fuzz-ish tests with hostile `PUT` bodies and XML; size and time caps.
3. **Write-back semantics.** Today a phone-completed reminder is pulled and "prefers COMPLETED and newer timestamps". Serving directly makes the phone's `PUT` authoritative for that row; the spike lists which fields a phone may change (summary, start/end, status, due, location) and ignores the rest.

## Acceptance criteria

Spike (S): with `CALDAV_SERVER=embedded`, an iPhone and a Mac add the account from the existing profile; interviews appear in Calendar, follow-ups in Reminders; creating, editing, completing and deleting on the phone shows in the app within a minute, and the app's changes show on the phone; wrong password gets 401 and is throttled; hostile bodies are rejected; no secret is logged.
Cutover (P): all of the above with Radicale removed; one-time data check shows every existing event/todo present; backup/restore drill passes; `cargo audit`, Trivy and the full local gate are green.

## Docs impact

ADR-012 (supersedes ADR-010's server choice), `docs/trust.md` (new listener, Basic auth, throttle), `docs/architecture.md`, README calendar section, `.env.example`, `docs/glossary.md` if terms change.

## Estimates (not budgets)

Spike ~700 lines Rust plus tests. Cutover ~800 lines added, ~3,000 removed.
