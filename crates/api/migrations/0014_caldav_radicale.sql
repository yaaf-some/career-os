-- EVO-26: Apple Calendar (VEVENT) & Reminders (VTODO) via Radicale CalDAV.
-- Shared tables use additive ALTER TABLE ... ADD COLUMN only so parallel
-- Wave 1 branches (EVO-25) merge without table-rebuild conflicts.

ALTER TABLE calendar_events ADD COLUMN caldav_uid TEXT;
ALTER TABLE calendar_events ADD COLUMN caldav_href TEXT;
ALTER TABLE calendar_events ADD COLUMN caldav_etag TEXT;
ALTER TABLE calendar_events ADD COLUMN location TEXT;
ALTER TABLE calendar_events ADD COLUMN source TEXT NOT NULL DEFAULT 'gcal'
    CHECK (source IN ('gcal', 'caldav'));
ALTER TABLE calendar_events ADD COLUMN sync_state TEXT NOT NULL DEFAULT 'synced'
    CHECK (sync_state IN ('synced', 'pending_push', 'pending_delete'));
ALTER TABLE calendar_events ADD COLUMN updated_at TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_calendar_events_caldav_uid
    ON calendar_events (caldav_uid) WHERE caldav_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_calendar_events_source
    ON calendar_events (source, sync_state);

CREATE TABLE IF NOT EXISTS caldav_todos (
    id TEXT PRIMARY KEY NOT NULL,
    caldav_uid TEXT NOT NULL UNIQUE,
    caldav_href TEXT,
    caldav_etag TEXT,
    application_id TEXT REFERENCES applications (id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    notes TEXT,
    due_at TEXT,
    status TEXT NOT NULL DEFAULT 'needs_action'
        CHECK (status IN ('needs_action', 'completed', 'cancelled')),
    completed_at TEXT,
    link_source TEXT NOT NULL DEFAULT 'auto'
        CHECK (link_source IN ('auto', 'manual')),
    sync_state TEXT NOT NULL DEFAULT 'synced'
        CHECK (sync_state IN ('synced', 'pending_push', 'pending_delete')),
    remote_modified_at TEXT,
    local_updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_caldav_todos_application_id
    ON caldav_todos (application_id, status);
CREATE INDEX IF NOT EXISTS idx_caldav_todos_sync_state
    ON caldav_todos (sync_state);

CREATE TABLE IF NOT EXISTS caldav_sync_runs (
    id TEXT PRIMARY KEY NOT NULL,
    status TEXT NOT NULL DEFAULT 'running'
        CHECK (status IN ('running', 'succeeded', 'partial', 'failed')),
    events_pushed INTEGER NOT NULL DEFAULT 0,
    events_pulled INTEGER NOT NULL DEFAULT 0,
    events_pruned INTEGER NOT NULL DEFAULT 0,
    todos_pushed INTEGER NOT NULL DEFAULT 0,
    todos_pulled INTEGER NOT NULL DEFAULT 0,
    todos_completed INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_caldav_sync_runs_started_at
    ON caldav_sync_runs (started_at DESC);
