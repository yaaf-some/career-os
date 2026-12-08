-- Anthropic as an opt-in AI provider (ADR-016). One row per user database, or none.
-- The API key is sealed with the same cipher as the other app secrets (ADR-013):
-- only ciphertext is stored. `confirmed_at` is the per-user confirmation of the
-- warning; switching back to local clears it, so turning Anthropic on again asks again.
CREATE TABLE IF NOT EXISTS ai_anthropic_settings (
    id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
    active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
    model TEXT,
    key_ciphertext TEXT,
    confirmed_at TEXT,
    updated_at TEXT NOT NULL
);
