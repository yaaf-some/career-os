-- AI-led discovery (EVO-18). Additive: no existing row changes.
-- Source names carry no CHECK: the list grows with the sources.

-- One row per source: where it got to, and how its last calls went.
CREATE TABLE discovery_source_state (
    source TEXT PRIMARY KEY NOT NULL,
    cursor TEXT,
    last_success_at TEXT,
    last_error TEXT,
    backoff_until TEXT,
    off_reason TEXT,
    updated_at TEXT NOT NULL
);

-- One row per nightly run, with counts per source.
CREATE TABLE discovery_runs (
    id TEXT PRIMARY KEY NOT NULL,
    status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'partial', 'failed')),
    stop_reason TEXT,
    counts_json TEXT NOT NULL DEFAULT '{}',
    started_at TEXT NOT NULL,
    ended_at TEXT
);

CREATE INDEX idx_discovery_runs_started ON discovery_runs (started_at);

CREATE TABLE discovery_queries (
    id TEXT PRIMARY KEY NOT NULL,
    source TEXT NOT NULL,
    query_text TEXT NOT NULL,
    parts_json TEXT NOT NULL,
    origin TEXT NOT NULL CHECK (origin IN ('seed', 'model')),
    reason TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at TEXT NOT NULL,
    decided_at TEXT,
    last_used_at TEXT,
    last_yield INTEGER,
    UNIQUE (source, query_text)
);

-- Boards found by probing. Counts only: no posting text.
CREATE TABLE discovery_boards (
    id TEXT PRIMARY KEY NOT NULL,
    provider TEXT NOT NULL,
    board_name TEXT NOT NULL,
    origin TEXT NOT NULL,
    status TEXT NOT NULL,
    last_checked_at TEXT,
    posting_count INTEGER,
    match_count INTEGER,
    created_at TEXT NOT NULL,
    UNIQUE (provider, board_name)
);

CREATE INDEX idx_discovery_boards_checked ON discovery_boards (last_checked_at);

-- Candidates from the sources. Their text passes the posting guard before it
-- is written here.
CREATE TABLE discovery_hits (
    id TEXT PRIMARY KEY NOT NULL,
    run_id TEXT REFERENCES discovery_runs (id) ON DELETE SET NULL,
    source TEXT NOT NULL,
    url TEXT NOT NULL,
    url_key TEXT NOT NULL UNIQUE,
    posting_ref TEXT,
    title TEXT,
    company TEXT,
    location TEXT,
    excerpt TEXT,
    guard_flags_json TEXT,
    content_hash TEXT,
    class TEXT,
    classed_by TEXT,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
);

CREATE INDEX idx_discovery_hits_seen ON discovery_hits (last_seen_at);
CREATE INDEX idx_discovery_hits_posting ON discovery_hits (posting_ref);

-- What waits for the user's approval. A decided row keeps its key, so the same
-- thing is never suggested again.
CREATE TABLE discovery_suggestions (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('job', 'board', 'query')),
    dedupe_key TEXT NOT NULL UNIQUE,
    source TEXT NOT NULL,
    hit_id TEXT REFERENCES discovery_hits (id) ON DELETE SET NULL,
    payload_json TEXT NOT NULL,
    quotes_json TEXT,
    reason TEXT,
    possible_duplicate_job_id TEXT REFERENCES jobs (id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
    created_at TEXT NOT NULL,
    decided_at TEXT,
    job_id TEXT REFERENCES jobs (id) ON DELETE SET NULL,
    source_id TEXT REFERENCES sources (id) ON DELETE SET NULL
);

CREATE INDEX idx_discovery_suggestions_status ON discovery_suggestions (status, kind, created_at);

-- The discovery source a job came from, for its badge, its credit and a later
-- delete. NULL for every other job.
ALTER TABLE jobs ADD COLUMN discovered_via TEXT;
