-- EVO-11 PR 2: posting facts v2, the fit tables and the daily picks (additive).
-- New tables, four new `jobs` columns and one new `job_events` column. Nothing is
-- dropped, renamed or rewritten, and `jobs` is not rebuilt (it is the parent of
-- most tables). The current-result and event columns (`jobs.fit_id`,
-- `job_events.fit_id`, `daily_picks.fit_id`) carry no foreign key, so a job
-- row and a fit row never block each other's delete.

-- Extraction results. Append-only: a new extraction is a new row.
CREATE TABLE job_facts (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    input_hash TEXT NOT NULL,
    schema_version INTEGER NOT NULL,
    prompt_version TEXT NOT NULL,
    model TEXT NOT NULL,
    seed INTEGER,
    status TEXT NOT NULL CHECK (status IN ('ok', 'failed')),
    error_code TEXT,
    facts_json TEXT,
    quote_report_json TEXT,
    posting_text TEXT,
    truncated INTEGER NOT NULL DEFAULT 0 CHECK (truncated IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_job_facts_job_hash ON job_facts (job_id, input_hash, status, schema_version);

-- The canonical settings each result was computed with. Keyed by their hash.
CREATE TABLE fit_configs (
    config_hash TEXT PRIMARY KEY NOT NULL,
    canonical_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Fit results. Append-only; `jobs.fit_id` names the current one.
CREATE TABLE job_fit (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    facts_id TEXT REFERENCES job_facts (id) ON DELETE CASCADE,
    config_hash TEXT NOT NULL REFERENCES fit_configs (config_hash),
    engine_version INTEGER NOT NULL,
    inputs_json TEXT NOT NULL,
    verdict TEXT NOT NULL CHECK (verdict IN ('pass', 'stretch', 'drop', 'unscored')),
    primary_rule TEXT,
    matched_rules_json TEXT NOT NULL DEFAULT '[]',
    flags_json TEXT NOT NULL DEFAULT '[]',
    parts_json TEXT,
    score REAL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_job_fit_job ON job_fit (job_id, created_at);
CREATE INDEX idx_job_fit_config ON job_fit (config_hash);

-- Top picks. A job is picked once (unique job_id).
CREATE TABLE daily_picks (
    id TEXT PRIMARY KEY NOT NULL,
    day TEXT NOT NULL,
    job_id TEXT NOT NULL UNIQUE REFERENCES jobs (id) ON DELETE CASCADE,
    rank INTEGER NOT NULL,
    fit_id TEXT,
    score REAL NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_daily_picks_day ON daily_picks (day, rank);

-- The current result, for lists. Written by the fit run, read by the lists.
ALTER TABLE jobs ADD COLUMN fit_id TEXT;
ALTER TABLE jobs ADD COLUMN fit_score REAL;
ALTER TABLE jobs ADD COLUMN fit_verdict TEXT;
ALTER TABLE jobs ADD COLUMN fit_json TEXT;
CREATE INDEX idx_jobs_fit_score ON jobs (triage_status, fit_score);

-- The result the owner saw when they gave a verdict.
ALTER TABLE job_events ADD COLUMN fit_id TEXT;
CREATE INDEX idx_job_events_fit_id ON job_events (fit_id);
