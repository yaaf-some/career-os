# EVO-29 · Onboarding, owner account and in-app connections

**Status:** Approved (2026-12-02, owner approved with the recommended answers to all five decisions). Owner chose option A on 2026-12-02: Tailscale stays the login, a passkey unlocks secrets.
**Linear:** to be created (EVO-29). Related: EVO-5 (passkey step-up, dropped in EVO-24; this is its smaller replacement), EVO-27a (the integrations being configured), EVO-27b (token key fate).

## Problem

After EVO-27a the owner must edit `.env` by hand and restart containers to set up mail (IMAP), the morning digest (SMTP), Web Push keys and the Apple Calendar server. That is slow, easy to get wrong, and keeps every secret in plain text on disk. The app also has no notion of an owner account beyond the Tailscale login header, so anyone using the owner's unlocked phone on the tailnet can read or change mail settings.

## Goals

1. A first-run **setup wizard** at `/setup` (re-enterable from Settings) that claims the owner account and guides each connection: you, mail, digest, calendar, alerts. Every step is skippable and saved as it goes.
2. A **passkey** (WebAuthn, Face ID or Touch ID) registered in the wizard. It unlocks secret-bearing actions for 15 minutes. Tailscale stays the login and the network gate; browsing the app is unchanged.
3. **Secrets move into the app.** They are stored encrypted in SQLite, shown as "set", never returned by any API, and applied **without restarting** the app.
4. **Autodetect** wherever it is safe: mail provider settings from the email address, Drafts and Sent folders, timezone, the tailnet address, push keys, calendar credentials, iPhone install state.
5. `.env` keeps working. A value set in the app wins over `.env`; the UI shows where each value comes from.

## Non-goals

* No passwords or second login system. No multi-user, no passkey gate on browsing, no passkey-only login (rejected option B).
* No new outbound mail. The digest to the owner stays the only send (ADR-011).
* No third-party lookup of settings. Only the domain of the owner's own address is looked up, on that domain's own host or the built-in table. No central provider directory.
* No OAuth for mail. Providers that need an app password (iCloud, Gmail, Fastmail) get provider-specific instructions.
* The app does not run `tailscale serve` or edit host settings; it shows the exact command.
* Google teardown and the fate of `TOKEN_ENCRYPTION_KEY` stay in EVO-27b (see Decisions).

## Design

**Account.** One row in `account`, created on first setup for the current Tailscale login (already required to equal `ALLOWED_AUTH_USER` by the auth middleware). Passkeys live in `passkeys` (several allowed, each with a name and last-used time). Library: `webauthn-rs` (MPL-2.0, maintained). The relying-party ID is the host the owner is using (`*.ts.net` or `localhost`), pinned at first registration; a different host needs a new passkey. WebAuthn needs HTTPS, which the tailnet address has.

**Unlock.** A passkey assertion creates a row in `unlock_sessions` (hash of a random token) and sets a `__Host-` cookie: `HttpOnly; Secure; SameSite=Strict; Path=/`, 15 minutes, not sliding. An `Unlocked` extractor guards: saving or testing connection credentials, provisioning the calendar login, downloading the Apple profile, adding or removing passkeys, and re-running setup. Attempts are rate-limited. Reading is not an option: secrets are write-only through the API. CSRF protection (`X-CareerOS-Client`, `Sec-Fetch-Site`) is unchanged.

**Recovery.** `career-os-api --reset-setup` (via `docker exec`, host access is already trusted per `docs/trust.md`) deletes passkeys and unlock sessions and re-opens setup. It never touches secrets or data.

**Secrets at rest.** New table `integration_config(name, config_json, secrets_ciphertext, updated_at)`. Secrets are sealed with the existing AES-256-GCM `TokenCipher`. Key source, in order: `SECRETS_KEY`, the older `TOKEN_ENCRYPTION_KEY`, then a key generated on first setup and written to `{DATA_DIR}/secrets.key` (mode 0600, never in the database, so backups and Litestream replicas do not carry usable secrets). Secrets are redacted in every `Debug` and log line (existing pattern).

**Live config.** Integration clients (`imap`, `push`, `smtp`, `caldav`) move from fixed `AppState` fields into one `Integrations` holder that is rebuilt on save. The scheduler and sync code read it per tick, so a saved change applies on the next run with no restart. Effective value = in-app value if present, else `.env`.

**Autodetect (module `onboarding/detect.rs`).**

| Setting | How it is found |
| --- | --- |
| IMAP and SMTP host, port, TLS | A built-in table (iCloud, Fastmail, Gmail, Outlook, Yahoo), then the address domain's own `autoconfig.<domain>/mail/config-v1.1.xml` and `/.well-known/autoconfig/mail/` through the existing SSRF-guarded fetcher (public https, no redirects, 64 KiB cap). Only the domain leaves the machine. |
| Verified | A real connect and login test: TLS, `CAPABILITY`, login, then the `\Drafts` and `\Sent` folders (the IMAP client already discovers them). Reports "connected, Drafts folder: X". SMTP is tested with connect plus auth, not by sending. |
| App password help | Provider-specific one-line steps and link from the table. |
| Digest address | Defaults to the mail address. |
| Timezone, quiet hours default | Browser timezone. |
| Tailnet address, Calendar public URL | Request host (`tailscale serve` sets it), plus the exact `tailscale serve` command for the Calendar port. |
| Push keys | Generated in the app (same code as `--generate-vapid-keys`). |
| iPhone readiness | Browser checks: installed to the Home Screen, notification permission, push support. The wizard shows the one next step. |
| Calendar login | The app creates the Radicale user and password itself and offers an **Apple profile** (`.mobileconfig`, CalDAV account) so the iPhone and Mac add Calendar and Reminders in one tap. |

Manual hosts the owner types are refused if they are loopback, link-local or a cloud metadata address. Private LAN hosts are allowed (a self-hosted mail server is plausible).

**Calendar provisioning.** Radicale reads credentials from an htpasswd file. A small new volume `radicale_auth` is mounted read-write in `app` and read-only in `radicale`; the app writes a bcrypt entry. This is the one compose change (flag for owner review).

**Web.** `/setup` wizard (steps: Welcome and passkey, You, Mail, Digest, Calendar, Alerts), built from `components/ui/` primitives and tokens only. Passkey calls use `PublicKeyCredential.parseCreationOptionsFromJSON` and `toJSON()`, feature-detected; no polyfill (browser policy). Browsers without it see "update iOS to use passkeys". The existing Mail and Alerts cards gain "Set up" and "Edit" paths into the same forms. A Settings → Account card lists passkeys.

**API (new).** `GET /api/setup/status`; `POST /api/setup/passkey/{start,finish}`; `POST /api/unlock/{start,finish}`; `POST /api/lock`; `GET|DELETE /api/passkeys`; `POST /api/setup/detect/mail`; `GET /api/integrations`; `PUT /api/integrations/{mail,smtp,caldav,push}` (write-only secrets); `POST /api/integrations/{mail,smtp}/test`; `POST /api/integrations/caldav/provision`; `GET /api/integrations/caldav/profile.mobileconfig`. Migration `0016_onboarding.sql`.

## Phone first, desktop second

Career OS is used daily on an installed iPhone app and on the Mac second (`docs/design/README.md`). Setup and Settings follow that order.

* **Everything is doable on the phone.** The passkey, mail, digest, alerts and the Apple Calendar profile are all completed from the installed iPhone app. The only step that needs the Mac is `tailscale serve` for the calendar port; the wizard shows that one command with a Copy button and says plainly that it is the only Mac step. Everything else works without it.
* **One decision per screen.** Single column, a sticky bottom action bar in the thumb zone (frosted, safe-area aware), large controls (`min-h-control`, 44px floor), a progress dots header, Back always available. On desktop the same steps sit in a centred two-pane layout (step list left, step right); no desktop-only features.
* **Phone input quality.** Correct keyboards (`inputmode="email"`, `autocapitalize="none"`, `autocorrect="off"`, `spellcheck=false`), 16px fields, paste-friendly app password fields with a show toggle, and `autocomplete` hints so iCloud Keychain and Passwords can fill. Detect values the phone already knows (timezone, installed state, notification permission).
* **Settings are rows and sheets.** On the phone each connection is an `InsetGroup` row (status, source, last sync) that opens a `Sheet` to edit; the desktop shows the same rows with a side panel. No wide forms, no horizontal scrolling.
* **Unlock at the moment of need.** There is no global lock screen. When an edit needs the passkey, a small sheet asks for Face ID, then continues the action the owner just tapped. A lock chip in Settings shows the time left.
* **Passkeys follow the owner.** Registered on the phone, the passkey syncs through iCloud Keychain to the Mac for the same address, so the desktop needs no second registration. The Account card still allows several.
* **Phone caveats checked on a real device:** passkey sign-in inside the installed app, the profile download (offer "Open in Safari" if the installed app cannot hand a profile to Settings), and the push permission prompt from a tap.

## Decisions to confirm at approval

1. **Key file in `DATA_DIR`** when no key is in `.env` (zero config). Alternative: require `SECRETS_KEY` in `.env` first.
2. **Shared `radicale_auth` volume** so the app can create the calendar login. Alternative: keep `scripts/radicale-init.sh` and show the command in the wizard.
3. **No passkey fallback** on browsers without `parseCreationOptionsFromJSON`. Alternative: a small hand-written converter.
4. **`TOKEN_ENCRYPTION_KEY`:** reuse its value as a key source now; EVO-27b keeps the key but renames the concept to `SECRETS_KEY`.
5. **Calendar port.** The phone needs `tailscale serve` for port 5232 (one Mac command, shown in the wizard). Alternative for later, not in EVO-29: serve CalDAV through the app's own address with a `/dav/` proxy, which removes the Mac step but adds a proxy to review.

## Acceptance criteria

1. First visit with no account shows the wizard; completing the passkey step creates the account for the current Tailscale login only. A different login still gets `403 NOT_A_USER`.
2. A passkey can be registered and used to unlock; unlock lasts 15 minutes and `POST /api/lock` ends it. Locked requests to guarded routes return `401 UNLOCK_REQUIRED` without side effects.
3. No API response, log line, `Debug` output or backup/replica contains a secret value (test scans responses and the database file for a planted secret).
4. Saving mail, digest, calendar or push settings takes effect on the next scheduler tick or manual action with no restart; the status endpoints reflect it at once.
5. `.env`-only deployments behave exactly as today; an in-app value overrides `.env`, and the UI shows the source of each value.
6. Mail autodetect returns correct IMAP and SMTP settings for each built-in provider and for a domain serving `autoconfig` XML (test server), makes no request to any host except the domain's own, and never sends the local part of the address.
7. The mail test reports connect, login and the Drafts/Sent folders; failures show a plain reason without echoing server text or credentials.
8. Manual host entry rejects loopback, link-local and metadata addresses.
9. The Apple profile imports on an iPhone and Mac and creates a working Calendar and Reminders account (manual check).
10. The whole wizard, except the one `tailscale serve` command, can be completed on an installed iPhone Home Screen app: passkey, push permission requested from a tap, test push arrives, Apple profile installs (manual check).
11. `career-os-api --reset-setup` removes passkeys and unlock sessions and leaves all other data.
12. UI contract and accessibility tests pass; every control has a keyboard path. The wizard and the connection sheets are built and tested at phone width (390 px) first, then desktop; no horizontal scroll at 320 px; touch targets meet the 44 px floor; the sticky action bar clears the home indicator.
13. `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, `npm run typecheck`, `npm test`, `npm run build` and the e2e suite (using a virtual authenticator) pass.

## Docs impact

New `ADR-012-onboarding-and-secrets.md`; `docs/trust.md` (account, unlock, secrets at rest, key file, recovery, autodetect network use); `docs/architecture.md` (live integrations holder, new routes); `docs/glossary.md` (passkey, unlock, setup); README setup section (wizard first, `.env` as the advanced path); `.env.example` comments; `project/STATE.md`.
