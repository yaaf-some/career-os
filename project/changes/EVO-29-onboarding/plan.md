# EVO-29 plan

Six PRs, each from `main` once the one before it has merged (no stacking, so CI runs on every PR). Line counts are estimates (about 3,900 in total); report a large overrun in the PR and stop to ask only past twice an estimate.

Checks for every PR: Rust (`cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`), Web (`npm run typecheck`, `npm test`, `npm run build` in `web/`), and the e2e suite for any user-visible change (`cd e2e && E2E_PORT=18300 npm test`).

## P1 · Secrets and live config (about 800 lines)

- [x] `crates/api/migrations/0016_onboarding.sql`: `account`, `passkeys`, `unlock_sessions`, `integration_config`.
- [x] `crates/api/src/secrets.rs`: key source order (`SECRETS_KEY`, `TOKEN_ENCRYPTION_KEY`, `{DATA_DIR}/secrets.key` created 0600 on first use), seal and open over the existing `TokenCipher`, redacted `Debug`.
- [x] `crates/api/src/integrations/live.rs`: an `Integrations` holder (imap, push, smtp, caldav and their configs) built from `.env` plus stored overrides, with `reload()`. Replace the fixed fields in `state.rs` and `main.rs`; update the 12 call sites in `scheduler.rs`, `sync/caldav.rs`, `routes/{mail,alerts,caldav,calendar}.rs`, `digest.rs`, `alerts.rs`.
- [x] Tests: override beats `.env`; reload changes the next call; a planted secret never appears in `Debug`, logs or `GET` responses.
- Verify: `cargo test -p career-os-api secrets integrations`, full Rust checks.
- Execution notes (deviations, none change scope or acceptance):
  - Settings are stored as env-style names (`IMAP_HOST`, `IMAP_PASSWORD`, ...) per group, so the existing `from_lookup` parsers are reused and an in-app value simply wins over `.env`. A group with no in-app values reuses the config parsed from `.env` unchanged.
  - The fixed `AppState` fields `imap`, `push`, `smtp` and `caldav` are now methods reading the live set (`state.imap()` and so on); settings structs are read through `state.integrations()`.
  - The Web Push and digest loops in `scheduler.rs` now always run and check the live settings on each tick, so turning them on in the app needs no restart. The mail and calendar sync intervals are still read once at startup (they are not connection settings the wizard edits); changing an interval applies after a restart.
  - Migration `0016` also creates the P2 tables (`account`, `passkeys`, `unlock_sessions`) so the schema changes once.

## P2 · Account, passkey and unlock (about 1,000 lines)

- [x] `Cargo.toml`: add `webauthn-rs` (pinned; note licence MPL-2.0, maintenance and `cargo audit` result in the PR). Dev-dependency for a software authenticator in tests.
- [x] `crates/api/src/account.rs` and `routes/account.rs`: setup status, passkey start/finish, unlock start/finish, lock, list and delete passkeys. RP ID pinned at first registration.
- [x] `middleware/unlock.rs`: `Unlocked` extractor, `__Host-` cookie, 15 minute expiry, attempt rate limit.
- [x] CLI flag `--reset-setup` in `main.rs`.
- [x] Tests: claim only for the allowed login; wrong RP ID refused; locked route returns `401 UNLOCK_REQUIRED` and changes nothing; expiry; reset leaves data.
- Verify: Rust checks; manual curl against the local stack with a software authenticator in the test.
- Execution notes (P2, none change scope or acceptance):
  - `webauthn-rs` 0.6.2 is MPL-2.0 and pure Rust (no OpenSSL). `cargo audit` shows the same four allowed warnings as before (chrono, chrono-tz, pin-utils, a yanked sha2); none come from the new crates. The software authenticator (`webauthn-authenticator-rs`, `softpasskey` feature) is a dev-dependency only.
  - The `Unlocked` extractor and `unlock_left` live in `middleware/unlock.rs`. The cookie is `__Host-career_os_unlock` over https and `career_os_unlock` on http localhost. Unlock failures are counted in `Ceremonies` (10 per 5 minutes), in memory.
  - The first passkey needs no unlock (nothing to unlock with); every later one does. The passkey host is pinned at the first claim, and any other host gets `PASSKEY_HOST_CHANGED`.
  - Routes: `GET /api/setup/status`, `POST /api/setup/passkey/{start,finish}`, `POST /api/setup/complete` (Unlocked), `POST /api/unlock/{start,finish}`, `POST /api/lock`, `GET /api/passkeys`, `DELETE /api/passkeys/{id}` (Unlocked). Tests drive the handlers with a software passkey.

## P3 · Autodetect and connection routes (about 1,000 lines)

- [x] `crates/api/src/onboarding/detect.rs`: provider table, autoconfig XML fetch through `scanner::http::Http` (public https, no redirects, 64 KiB), XML parse, host policy (refuse loopback, link-local, metadata).
- [x] `onboarding/probe.rs`: IMAP connect, login, `CAPABILITY`, special-use folders; SMTP connect and auth without sending. Errors are plain reasons, never server text.
- [x] `routes/integrations.rs`: `GET /api/integrations` (source and "set" flags only), `PUT` for mail, smtp, push (guarded by `Unlocked`), test routes, in-app VAPID generation.
- [x] Tests: each provider; a local autoconfig server; no request goes to any other host; local part never sent; hosts refused; secrets write-only.
- Verify: Rust checks; `cargo test -p career-os-api onboarding`.
- Execution notes (P3, none change scope or acceptance):
  - Size: about 1,700 lines with tests against the 1,000 estimate (1.7x); the tests are roughly half.
  - Built-in providers: iCloud, Fastmail, Gmail, Outlook, Yahoo. Autoconfig is read only from `autoconfig.<domain>` and `/.well-known/autoconfig/` on the address's own domain, parsed with `roxmltree` (already a dependency; DOCTYPE refused). Only IMAP servers offering implicit TLS are taken, because the IMAP client connects that way.
  - Host policy (`detect::check_host`, `probe::resolve_allowed`): refuses loopback, link-local (cloud metadata), unspecified, multicast and the Alibaba/Oracle/AWS-IPv6 metadata addresses; names are checked again after they resolve. Private LAN and tailnet addresses are allowed.
  - `GET /api/integrations` returns plain values (hosts, user names) so the edit sheet can prefill, and only `set` and `source` for secrets. The plan said "flags only"; plain values are not secrets and the owner already sees them in Settings.
  - Save, delete, tests and VAPID generation all need `Unlocked`; a router test proves a locked request changes nothing. Test routes take a candidate (request values over saved secrets over `.env`), so a password can be tried before it is saved.
  - Mail test reports connect, login and the Drafts and Sent folders. It does not list `CAPABILITY` separately. SMTP test connects and logs in with lettre's `test_connection` and sends nothing.
  - Generating push keys refuses to replace existing keys unless `rotate` is true, because replacing them makes every phone turn alerts on again.
  - Dev-dependency `tower` (util feature, MIT, already in Cargo.lock through axum) drives the router in the locked-request test.

## P4 · Calendar login and Apple profile (about 500 lines) — touches `docker-compose.yml`, owner review

- [x] `docker-compose.yml`: new volume `radicale_auth`, rw in `app`, ro in `radicale`; point Radicale's auth file at it (`deploy/radicale/config`). Keep `scripts/radicale-init.sh` working for `.env` users.
- [x] `onboarding/caldav.rs`: generate password, bcrypt entry (`bcrypt` crate, pinned), write the file atomically, verify with an authenticated `PROPFIND`, save the secret.
- [x] `GET /api/integrations/caldav/profile.mobileconfig`: unsigned CalDAV account payload from the request host and the stored login; guarded by `Unlocked`; `Cache-Control: no-store`.
- [x] Tests: file format, atomic write, profile payload fields, locked access refused.
- Verify: Rust checks; `docker compose config`; Trivy and hadolint in CI; live check on the stack.
- Execution notes (P4; the compose change was approved as Q6 A):
  - Layout: the `radicale_auth` volume is mounted at `/radicale-auth` in `app` (writable by uid 65532, made in the image so a new volume inherits that owner) and at `/etc/radicale/auth` read-only in `radicale`, whose config now reads `/etc/radicale/auth/users`. `app` and `radicale` still do not depend on each other.
  - Radicale refuses to start without its login file, so its entrypoint now waits until `/etc/radicale/auth/users` exists and then starts (no crash loop on a fresh install). Checked against a real Radicale in a throwaway compose project on another port: waits, starts within seconds of the file appearing, and picks up a changed password without a restart.
  - `scripts/radicale-init.sh` still works for `.env` users: a one-off container with the same image writes the volume (mode 0644, owner 65532) and the script retries its check while Radicale starts.
  - The file is mode 0644 (not 0600) because Radicale runs as another user and only reads it; it holds a salted bcrypt hash of a 192-bit random password.
  - Making the login again replaces the password (phones need the profile again) and keeps the username, so existing calendar data stays reachable. The calendar address is chosen once (this address's host on port 5232 unless typed) and kept.
  - The Apple profile is the one place the calendar password leaves the app, by necessity. It needs the unlock, is `no-store`, and uses stable identifiers so installing it again replaces the account.
  - **Rollout (owner):** after the new compose is deployed, the old login file in `radicale_data` is no longer read. Run `scripts/radicale-init.sh` once (uses the `.env` login) or make the login from the setup wizard, then reinstall the profile on devices if the password changed.

## P5 · Wizard and Settings (about 1,100 lines)

- [ ] `web/src/features/setup/`: `/setup` route and steps (passkey, you, mail, digest, calendar, alerts) built from `components/ui/` primitives and tokens, phone first (one decision per screen, sticky bottom action bar, `Sheet` for editing, correct keyboards and autofill hints), then a two-pane desktop layout; progress saved per step; every step skippable.
- [ ] Settings connection rows (`InsetGroup`) open a `Sheet` to edit (Mail and Morning email done; Alerts deferred, see P5c); an unlock sheet appears at the moment of need and resumes the tapped action.
- [x] `web/src/lib/passkey.ts`: feature-detected `parseCreationOptionsFromJSON` and `toJSON`; message when missing.
- [ ] Mail and Alerts cards get Set up and Edit paths (Mail done; Alerts deferred, see P5c); Settings → Account card (passkeys, lock now, re-run setup); iPhone readiness checks.
- [ ] Tests: Vitest for each step and the UI contract; e2e with a virtual authenticator for first-run setup, unlock and expiry.
- P5 ships in three PRs so each is reviewable: **P5a** (passkey helper, unlock sheet, Settings Account card), **P5b** (the `/setup` wizard), **P5c** (Edit sheets on the Mail, Digest and Alerts rows, e2e with a virtual authenticator). The Calendar step waits for Q6 (P4).
- Execution notes (P5a): the unlock sheet is one provider (`features/setup/unlock.tsx`). `withUnlock(action)` runs the action, and if the server answers `UNLOCK_REQUIRED` it asks for the passkey and runs the action once more, so the tap that started it is not lost. Without a provider (a bare component in a test) the action just runs. The server wraps WebAuthn options as `{ publicKey }`; the browser helpers get the inside.
- Execution notes (P5b): the wizard has five steps (Passkey, Mail, Morning email, Alerts, Done). There is no separate "You" step: nothing about you needs storing beyond what the other steps save, the time zone comes from the device when the morning email time is set, and the profile lives in Profile. The Calendar step is added with P4 once Q6 is answered. The mail login is kept in memory only and reused for the morning email, so the app password is typed once. Alerts takes two taps on purpose (make keys, then allow notifications) so iOS still sees a tap for its prompt. "Not now" on the first screen is remembered on the device and the offer stays in Settings → Account.
- Execution notes (P5b e2e): `e2e/specs/setup-passkey.spec.ts` drives a Chromium virtual authenticator on `localhost` (an IP cannot be a relying party): the passkey is registered, setup completes, a guarded write works while unlocked and is refused with `UNLOCK_REQUIRED` after Lock, and the passkey unlocks again. This is the test that proves the browser's passkey JSON matches the server's WebAuthn checks. The full suite (80 tests) passes.
- Execution notes (P5c): the Mail and Morning email rows each have a Set up or Edit button (Edit once configured) that opens a `Sheet` through `/settings?edit=mail|digest`. Opening and closing both replace the history entry, so Back after closing does not reopen it; an unknown `edit` value opens nothing. The sheets read `GET /api/integrations` and never show a secret: the password field is empty with "Saved" and means keep (the key is left out of `secrets`, because a blank one deletes it). A save replaces everything the app holds for the group, so the sheets send the app-saved plain values (for example the mailbox names) along with the edited ones; values that only come from `.env` are not copied. Test and Save send that same body, and Save does not depend on a passing Test. Both go through `withUnlock`, so a locked answer opens the passkey sheet and the action runs once more; the edit sheet stays under it. The wizard and the sheets share `features/setup/fields.tsx` (server and password fields).
- Execution notes (P5c, scope): the Alerts edit sheet was deferred by the owner on 2026-12-02 for size, and is a later small PR. Until then the Alerts card has no sheet: when keys are missing it links to `/setup` (the wizard has no link to its alerts step, so that link starts at the passkey step). Keys cannot be rotated from Settings yet. The two Alerts checkboxes above are open for that reason.
- Execution notes (P5c, text): text driven by `.env` is now driven by what is set up. The Mail and Morning email rows and the Alerts card say "Set in the app" or "From .env (server file)" from the group's `savedInApp` and `configured`. The "set in .env" instructions for mail, alerts, the digest and CalDAV are replaced (the calendar text now points to setup, which makes the login). Left as they are, because the app cannot edit them yet: the Google OAuth client and token key (`GoogleCard`, `GoogleCallbackNotice`, EVO-27b) and `GOOGLE_DRIVE_PROJECTS_FOLDER_ID`. The sync intervals are not edited in the app either, and their text never mentioned `.env`.
- Execution notes (P5c, tests): `e2e/specs/setup-passkey.spec.ts` now opens `/settings?edit=mail` on the phone after the unlock steps, locks, saves, is asked for the passkey, and the save goes through (host changed, saved password untouched). A second test on desktop checks that a link opens the sheet at the right and Escape closes it and drops the parameter. The desktop save with a passkey cannot run: the one account and its virtual passkey exist only after the phone test, and the desktop project runs first. The "unlock expiry" part of the Tests item above is not covered yet, so that box stays open.
- Execution notes (P5c, real devices 2026-12-03): Owner completed live deploy (`472c2db`, `--slug digest-0800`) and real-device iPhone/Mac verification (Mail password `"Saved"`/`"keep"` + autofill, passkey sheet over edit sheet with Escape/Cancel, `08:00` local digest default). Alerts edit sheet in Settings and unlock-expiry E2E coverage remain deferred follow-up items.
- Verify: Web checks; e2e at 390 x 844 first, then desktop, with a virtual authenticator; light and dark on an installed iPhone (manual checklist in the PR, including passkey, profile download and push permission inside the installed app).

## P6 · Docs and rollout (about 300 lines)

- [x] `docs/adr/ADR-013-onboarding-and-secrets.md`, `docs/trust.md`, `docs/architecture.md`, `docs/glossary.md`, README setup section, `.env.example`, `project/STATE.md`.
- [x] Rollout notes: backup first (`scripts/backup-db.sh`), run the wizard on the live stack, then remove the hand-set values from `.env` once the app shows them as "set".
- Verify: link check by reading; PII scan including untracked files.

- Execution notes (P6):
  - `ADR-012` was taken by EVO-31 (`ADR-012-rustical-caldav.md`), so onboarding and secrets landed as `docs/adr/ADR-013-onboarding-and-secrets.md`.
  - P5c Calendar step note below ("Needs PR #112 on main") was fulfilled by EVO-31 (`#117`/`#118`, RustiCal + `scripts/rustical-init.sh` + `--set-caldav`).
  - **Rollout (owner, on live stack):**
    1. Take a pre-change backup (`scripts/backup-db.sh`, or deploy via `bash scripts/deploy.sh --slug <name>` which backs up first).
    2. Run `/setup` (or Settings → Connections) on the live stack so Mail, Morning email, Web Push, and Calendar (`scripts/rustical-init.sh`) save encrypted into `integration_config`.
    3. Verify Settings shows `"Set in the app"` for each configured connection, then remove superseded `IMAP_*`, `SMTP_*`, and `VAPID_*` entries from `.env` (and keep a backup copy of `SECRETS_KEY` or `${DATA_DIR}/secrets.key` alongside `.env`, because live secrets currently sealed with `TOKEN_ENCRYPTION_KEY` or `secrets.key` stay encrypted in SQLite backups).
