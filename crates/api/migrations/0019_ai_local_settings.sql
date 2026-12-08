-- AI settings card: the local model server chosen in the app (ADR-007).
-- One row, or none. With no row the `AI_LOCAL_*` env values apply, so an
-- install that never saves anything behaves as before. Nothing else changes.
CREATE TABLE IF NOT EXISTS ai_local_settings (
    id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
    provider TEXT NOT NULL CHECK (provider IN ('ollama', 'llamacpp')),
    base_url TEXT NOT NULL,
    model TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
