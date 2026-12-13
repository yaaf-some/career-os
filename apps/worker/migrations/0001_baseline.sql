-- Baseline schema for the Workers/D1 rewrite (ADR-017). This is a clean reset, not a
-- replay of the 20 Rust-era migrations: self-hosting-only tables (CalDAV, IMAP,
-- local-AI, passkeys, Google) are gone. Discovery, fit scoring and tailoring tables
-- arrive with their features in later migrations.
-- D1 note: foreign keys are enforced by default; timestamps are ISO-8601 UTC text.

CREATE TABLE sources (
    id TEXT PRIMARY KEY NOT NULL,
    company TEXT NOT NULL,
    provider TEXT NOT NULL,
    careers_url TEXT NOT NULL,
    board_id TEXT,
    options_json TEXT,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    notes TEXT,
    last_scanned_at TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_sources_enabled ON sources (enabled);
CREATE UNIQUE INDEX uq_sources_provider_board ON sources (provider, board_id) WHERE board_id IS NOT NULL;

CREATE TABLE jobs (
    id TEXT PRIMARY KEY NOT NULL,
    canonical_key TEXT NOT NULL,
    url TEXT NOT NULL,
    company TEXT NOT NULL,
    title TEXT NOT NULL,
    location TEXT,
    workplace_type TEXT CHECK (workplace_type IS NULL OR workplace_type IN ('remote', 'hybrid', 'onsite', 'unknown')),
    salary_min INTEGER,
    salary_max INTEGER,
    salary_currency TEXT,
    posted_at TEXT,
    source_type TEXT NOT NULL CHECK (source_type IN ('ats_board', 'manual', 'discovery')),
    source_id TEXT REFERENCES sources (id) ON DELETE SET NULL,
    jd_text TEXT,
    triage_status TEXT NOT NULL DEFAULT 'pending_scoring'
        CHECK (triage_status IN ('pending_scoring', 'pending_triage', 'shortlisted', 'skipped', 'blacklisted')),
    fit_score REAL,
    archived_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX uq_jobs_canonical_key ON jobs (canonical_key);
CREATE INDEX idx_jobs_triage_score ON jobs (triage_status, fit_score);
CREATE INDEX idx_jobs_source_id ON jobs (source_id);

CREATE TABLE applications (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    stage TEXT NOT NULL DEFAULT 'shortlisted'
        CHECK (stage IN ('shortlisted', 'applied', 'recruiter', 'interviewing', 'offer', 'closed')),
    applied_at TEXT,
    next_followup_at TEXT,
    followup_count INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX uq_applications_job_id ON applications (job_id);
CREATE INDEX idx_applications_stage ON applications (stage);
CREATE INDEX idx_applications_next_followup_at ON applications (next_followup_at);

CREATE TABLE job_notes (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_job_notes_job_id ON job_notes (job_id);

CREATE TABLE job_tags (
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    PRIMARY KEY (job_id, tag)
);

CREATE TABLE contacts (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    role TEXT,
    company TEXT,
    email TEXT,
    profile_url TEXT,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE job_contacts (
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    contact_id TEXT NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
    PRIMARY KEY (job_id, contact_id)
);

CREATE TABLE activities (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT,
    occurred_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_activities_job_id ON activities (job_id, occurred_at);

CREATE TABLE job_events (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    from_value TEXT,
    to_value TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_job_events_job_id ON job_events (job_id);
CREATE INDEX idx_job_events_created_at ON job_events (created_at);

CREATE TABLE saved_views (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    query_json TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE settings (
    key TEXT PRIMARY KEY NOT NULL,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE sync_runs (
    id TEXT PRIMARY KEY NOT NULL,
    run_type TEXT NOT NULL CHECK (run_type IN ('ats_scan', 'discovery', 'scoring', 'manual_ingest')),
    status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'partial', 'failed')),
    items_fetched INTEGER NOT NULL DEFAULT 0,
    items_ingested INTEGER NOT NULL DEFAULT 0,
    items_filtered INTEGER NOT NULL DEFAULT 0,
    items_errored INTEGER NOT NULL DEFAULT 0,
    meta_json TEXT,
    error_message TEXT,
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    finished_at TEXT
);
CREATE INDEX idx_sync_runs_type_started ON sync_runs (run_type, started_at);

-- Append-only record of owner actions (who/what/when); never updated in place.
CREATE TABLE audit_log (
    id TEXT PRIMARY KEY NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT,
    detail_json TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_audit_log_created_at ON audit_log (created_at);
