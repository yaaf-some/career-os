-- Persistent storage for WaterLine sea chest finds and their states.
-- Backward compatible: adds one table only; no existing tables are modified.
-- Unbounded by design: new finds are never blocked because the chest is full.
-- File only: do not apply remotely from an agent session; CI/deploy runs migrations.

CREATE TABLE sea_chest_finds (
    job_id TEXT PRIMARY KEY NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    state TEXT NOT NULL DEFAULT 'sealed'
        CHECK (state IN ('sealed', 'opened', 'chased', 'kept', 'thrown_back')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_sea_chest_finds_state_updated ON sea_chest_finds (state, updated_at DESC, job_id);
