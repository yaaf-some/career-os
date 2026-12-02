-- EVO-29: owner account, passkeys, unlock sessions and in-app connection settings.

-- One row at most: the owner account claimed on first setup.
CREATE TABLE IF NOT EXISTS account (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    login TEXT NOT NULL,
    rp_id TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    setup_completed_at TEXT
);

-- Registered passkeys (WebAuthn credentials), several allowed.
CREATE TABLE IF NOT EXISTS passkeys (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    credential_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    last_used_at TEXT
);

-- Short unlock sessions. Only a hash of the cookie token is stored.
CREATE TABLE IF NOT EXISTS unlock_sessions (
    token_hash TEXT PRIMARY KEY NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_unlock_sessions_expires_at ON unlock_sessions (expires_at);

-- In-app connection settings by group ('mail', 'smtp', 'caldav', 'push').
-- `config_json` holds plain settings as env-style keys; `secrets_ciphertext`
-- holds the secret keys sealed with the secrets key (never stored in here).
CREATE TABLE IF NOT EXISTS integration_config (
    name TEXT PRIMARY KEY NOT NULL CHECK (name IN ('mail', 'smtp', 'caldav', 'push')),
    config_json TEXT NOT NULL DEFAULT '{}',
    secrets_ciphertext TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
