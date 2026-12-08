# Single-user auth, onboarding and secrets

Request path, passkey unlock, setup wizard and encrypted secrets (single-user collapse, onboarding / in-app account and passkeys).

> Code facts here were checked against `crates/api`, `web/` and `scanner/` when this file was split out of `docs/architecture.md`. Index: [README.md](README.md).

## Single-User Auth, Onboarding & Secrets

See [ADR-013](../adr/ADR-013-onboarding-and-secrets.md) and [trust.md](../trust.md) sections 1–2.

- **Single database:** the single-user collapse folded household multi-tenancy (`career-os-control.db`, `users/<id>/data.db`) into the single `career-os.db` (`DATABASE_URL`) inside `career_os_db`. Non-owner logins receive `403 NOT_A_USER`.
- **Request path:** `tailscale serve` → security headers (`middleware/security_headers.rs`, outermost) → Tailscale login verification (`middleware/auth.rs`, `AUTH_USER_HEADER` vs `ALLOWED_AUTH_USER`) → CSRF check (`X-CareerOS-Client`, `Sec-Fetch-Site` / `Origin`) → optional `Unlocked` extractor (`middleware/unlock.rs`, `401 UNLOCK_REQUIRED`) → handlers on `AppState`.
- **Probes:** `/healthz` is liveness (always `200`). `/readyz` takes a write lock on `career-os.db` (`BEGIN IMMEDIATE` then `ROLLBACK`, 250 ms lock wait, 1 s cap) and returns `200` or `503` with booleans only. Neither needs a login.
- **Account, passkey & unlock (`crates/api/src/account.rs`, `routes/account.rs`, `0016_onboarding.sql`):**
  - `account` (single row, `id = 1`) binds to `ALLOWED_AUTH_USER` and pins `rp_id` on first passkey claim (`409 PASSKEY_HOST_CHANGED` on another host). `passkeys` stores WebAuthn credentials (`webauthn-rs` `0.6.2`). `unlock_sessions` stores SHA-256 `token_hash` for 15-minute non-sliding sessions (`__Host-career_os_unlock` over HTTPS, `career_os_unlock` on HTTP localhost).
  - Routes: `GET /api/setup/status`, `POST /api/setup/passkey/{start,finish}`, `POST /api/setup/complete` (`Unlocked`), `POST /api/unlock/{start,finish}`, `POST /api/lock`, `GET /api/passkeys`, `DELETE /api/passkeys/{id}` (`Unlocked`; refuses `409 LAST_PASSKEY`).
  - Host recovery: `career-os-api --reset-setup` drops `unlock_sessions`, `passkeys`, and `account` without touching `integration_config` or data.
- **Secrets & live integrations (`crates/api/src/secrets.rs`, `integrations/live.rs`, `routes/integrations.rs`):**
  - `SecretStore` seals secrets in `integration_config` with AES-256-GCM using `SECRETS_KEY`, then `TOKEN_ENCRYPTION_KEY` / `CAREER_OS_TOKEN_KEY`, else auto-created `{DATA_DIR}/secrets.key` (`0600`).
  - `LiveIntegrations` (`Arc<RwLock<Arc<IntegrationSet>>>` on `AppState`) layers in-app overrides over `.env` (`App` > `Env` > `Unset`) and refreshes via `state.reload_integrations()` on saves, deletes, VAPID generation, `GET /api/integrations`, and CalDAV sync ticks (sync intervals still read at startup).
  - Routes: `POST /api/setup/detect/mail`, `GET /api/integrations`, `PUT /api/integrations/{group}`, `DELETE /api/integrations/{group}`, `POST /api/integrations/{mail,smtp}/test`, `POST /api/integrations/push/generate`, `GET /api/integrations/caldav/profile.mobileconfig` (`Unlocked`, `Cache-Control: no-store`).
- **Setup & Settings UI (`web/src/features/setup/`, `web/src/features/settings/`):** `/setup` wizard (`passkey`, `mail`, `digest`, `alerts`, `calendar`, `done`; non-blocking `FirstRunOffer` stored in `career-os.setup-dismissed`), `UnlockProvider` (`withUnlock`), `AccountCard`, and `/settings?edit=mail|digest|alerts` edit sheets.
