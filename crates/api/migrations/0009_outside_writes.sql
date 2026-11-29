-- JOB-15 PR B: every write the app makes outside itself (Google Docs, Gmail
-- drafts, Calendar events, Linear issues), for daily limits and a visible log.
-- One table per user database, so rows are always the caller's own.
CREATE TABLE outside_writes (
    id TEXT PRIMARY KEY NOT NULL,
    created_at TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('doc', 'draft', 'event', 'linear')),
    job_id TEXT,
    title TEXT NOT NULL,
    -- `started` until the outside service answers. `released` means nothing
    -- was attempted (e.g. the AI step failed first) and doesn't count.
    status TEXT NOT NULL CHECK (status IN ('started', 'done', 'failed', 'released')),
    target_id TEXT,
    target_url TEXT,
    error TEXT,
    finished_at TEXT
);

CREATE INDEX idx_outside_writes_kind_created ON outside_writes (kind, created_at);
