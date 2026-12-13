# ADR-013: In-app onboarding, passkey unlock, and sealed secrets

- **Status:** Accepted (2026-12-02, EVO-29). Supersedes the `.env`-only credential requirement in [ADR-011](ADR-011-imap-drafts-and-owner-digest.md) (mail, morning digest, Web Push) and complements [ADR-012](ADR-012-rustical-caldav.md) (RustiCal CalDAV). `TOKEN_ENCRYPTION_KEY` teardown stays in EVO-27b. See `project/changes/EVO-29-onboarding/spec.md`.

## Context

After EVO-27a ([ADR-011](ADR-011-imap-drafts-and-owner-digest.md)) and EVO-31 ([ADR-012](ADR-012-rustical-caldav.md)), Apple Mail (IMAP), the owner morning digest (SMTP), Web Push VAPID keys, and CalDAV credentials were configured in `.env` and required editing files on the Mac host and restarting containers. At the same time, the application had no secondary lock above Tailscale identity, so any unlocked device on the tailnet could read connection settings or change credentials.

The owner needed a phone-first setup flow that works from the installed iPhone PWA without requiring `.env` edits or container restarts, while preserving `.env` as an explicit fallback and keeping secrets out of API responses, logs, and SQLite backups.

## Decision

1. **Single Owner Account & WebAuthn Passkey Unlock (`crates/api/src/account.rs`, `middleware/unlock.rs`, `routes/account.rs`, `0016_onboarding.sql`):**
   - `account` stores one row (`id CHECK (id = 1)`) bound to `ALLOWED_AUTH_USER` (`ALLOWED_TAILSCALE_USER` legacy alias) and pins `rp_id` at first registration; a request from a different host receives `409 PASSKEY_HOST_CHANGED`.
   - `passkeys` stores WebAuthn credentials registered via pure-Rust `webauthn-rs` (`0.6.2`, MPL-2.0, `default-features = false`). The first passkey requires no unlock; registering additional passkeys or deleting a passkey requires an active unlock, and deleting the final passkey is refused (`409 LAST_PASSKEY`).
   - `unlock_sessions` stores `token_hash` (SHA-256 hex of 32 random URL-safe bytes), never the raw token. Unlock lasts `UNLOCK_SECS = 900` (15 minutes, non-sliding) and sets an `HttpOnly; SameSite=Strict; Path=/; Max-Age=900` cookie: `__Host-career_os_unlock` (`Secure`) over HTTPS, or `career_os_unlock` over plain HTTP on localhost.
   - `Unlocked` (`middleware/unlock.rs`) fails closed with `401 UNLOCK_REQUIRED` on locked requests before running handlers. Failed unlock ceremonies are rate-limited in memory (`MAX_FAILURES = 10` per `FAILURE_WINDOW = 300s` -> `429 UNLOCK_RATE_LIMITED`).
   - Host-side recovery runs `career-os-api --reset-setup` (`crates/api/src/main.rs`), clearing `unlock_sessions`, `passkeys`, and `account` while keeping `integration_config` and all user data intact.

2. **Encrypted Secrets at Rest (`crates/api/src/secrets.rs`, `0016_onboarding.sql`):**
   - `integration_config(name, config_json, secrets_ciphertext, updated_at)` stores per-group overrides (`mail`, `smtp`, `caldav`, `push`), sealing secret values (`IMAP_PASSWORD`, `SMTP_PASSWORD`, `RADICALE_PASSWORD`, `VAPID_PRIVATE_KEY`) with `TokenCipher` (AES-256-GCM, `"v1:"` + 12-byte nonce + ciphertext).
   - Key source precedence in `SecretStore`: (1) `SECRETS_KEY` env var, (2) `TOKEN_ENCRYPTION_KEY` / `CAREER_OS_TOKEN_KEY` env var, (3) `{DATA_DIR}/secrets.key` created with `create_new(true)` and mode `0o600` on first secret write (`cipher_or_create()`). A malformed env key fails startup; a missing or wrong key on load marks affected groups in `Overrides.locked` so plain overrides and `.env` fallbacks stay usable without crashing.
   - The encryption key never enters SQLite, so nightly backups and Litestream replicas carry ciphertext only. Secrets are write-only (`GET /api/integrations` returns `set` and `source` flags only), omitted secret keys preserve saved values while `""` deletes them, and `Debug` redacts every secret.

3. **Live Integrations Holder (`crates/api/src/integrations/live.rs`, `state.rs`, `scheduler.rs`):**
   - `LiveIntegrations` (`Arc<RwLock<Arc<IntegrationSet>>>` on `AppState`) merges in-app overrides over `.env` (`App` > `Env` > `Unset`) and reloads on in-app saves, deletes, and VAPID key generation (`AppState::reload_integrations`), as well as before `list_integrations` and CalDAV sync ticks so host-initiated `career-os-api --set-caldav` applies with no restart.
   - `MAIL_SYNC_INTERVAL_HOURS` and `CALDAV_SYNC_INTERVAL_MINUTES` still configure ticker intervals once at startup.

4. **Autodetect, Safe Probes, and Apple Profile (`crates/api/src/onboarding/`, `routes/integrations.rs`):**
   - `onboarding/detect.rs` resolves mail settings from a built-in provider table (`PROVIDERS`: iCloud, Fastmail, Gmail, Outlook, Yahoo) or domain-only Thunderbird autoconfig XML (`https://autoconfig.<domain>/mail/config-v1.1.xml`, `https://<domain>/.well-known/autoconfig/mail/config-v1.1.xml`) through the SSRF-guarded `Http` client (`64 KiB` cap, public HTTPS, no redirects, `roxmltree` with DOCTYPE refused, implicit TLS IMAP only). The local part of the address never leaves the machine.
   - Manual and resolved hosts pass `detect::check_host` + `probe::resolve_allowed`, blocking loopback, link-local/metadata (`169.254.169.254`, `100.100.100.200`, `192.0.0.192`, `fd00:ec2::254`, `metadata.google.internal`, `instance-data`), unspecified, and multicast addresses while permitting private LAN and tailnet hosts.
   - `onboarding/probe.rs` tests IMAP (`CAPABILITY` + `\Drafts`/`\Sent` discovery) and SMTP auth (without sending) and maps failures into a fixed `ProbeReport` enum without leaking raw server strings.
   - `POST /api/integrations/push/generate` generates VAPID keys inside the app (`409 PUSH_ALREADY_SET` unless `rotate: true`).
   - `GET /api/integrations/caldav/profile.mobileconfig` (guarded by `Unlocked`, `Cache-Control: no-store`) renders an unsigned Apple Calendar & Reminders profile using the request host / `RADICALE_PUBLIC_URL` and the sealed token saved by `scripts/rustical-init.sh` -> `--set-caldav`.

5. **Phone-First Setup UI (`web/src/features/setup/`, `web/src/lib/passkey.ts`, `web/src/features/settings/`):**
   - `/setup` guides `passkey`, `mail`, `digest`, `alerts`, `calendar`, and `done` (each step skippable; non-blocking `FirstRunOffer` banner dismisses to `localStorage` key `career-os.setup-dismissed`).
   - `UnlockProvider` (`withUnlock`) intercepts `401 UNLOCK_REQUIRED`, opens the passkey prompt, and retries the action once. WebAuthn calls use feature-detected `PublicKeyCredential.parseCreationOptionsFromJSON`, `parseRequestOptionsFromJSON`, and `toJSON()` without polyfills.
   - Settings exposes `AccountCard` and `/settings?edit=mail|digest` edit sheets (`DigestStep` and `DigestEditSheet` default unset digest time to `08:00` device-local); the Alerts edit sheet is deferred to a follow-up PR and currently links to `/setup` when push keys are missing.

## Consequences

**Positive**

- Mail, morning digest, Web Push, and CalDAV configuration work from the installed iPhone PWA with live reload and zero plaintext secrets in SQLite or backups.
- Secret-bearing reads/writes and `.mobileconfig` downloads require a physical passkey assertion scoped to the pinned tailnet/localhost origin.
- `.env`-only deployments continue to behave identically, with explicit per-group precedence and UI source labels (`Set in the app` vs `From .env`).

**Trade-offs and residual risks**

- When no `SECRETS_KEY` or `TOKEN_ENCRYPTION_KEY` is set, `${DATA_DIR}/secrets.key` holds the sole decryption key; losing `${DATA_DIR}` without a copy renders sealed `integration_config` secrets unreadable (`Overrides.locked`) until re-entered.
- `TOKEN_ENCRYPTION_KEY` remains accepted as a fallback key source for existing live databases whose `integration_config` rows were sealed before `SECRETS_KEY` was introduced (Google OAuth itself was removed in EVO-27b).
- The unsigned `.mobileconfig` endpoint necessarily transmits the sealed CalDAV app token to the authenticated, unlocked owner device over tailnet TLS (`Cache-Control: no-store`); iOS requires opening that download in Safari rather than inside the Home Screen PWA.
