-- Posting extraction (ADR-020 tiers 1 and 2, ADR-021, ADR-022).
-- Forward-only and backward compatible: adds one nullable column and two tables.
-- 0006 is reserved for a teammate's branch; this number is taken from the brief.

-- Latency of each model call (docs/trust.md: log tier, model and latency, never prompts).
ALTER TABLE ai_audit ADD COLUMN latency_ms INTEGER CHECK (latency_ms IS NULL OR latency_ms >= 0);

-- One row per posting per engine version: the processed marker. A job with no row, or one
-- still at 'signals' (its model step was skipped for budget), is picked by the extraction run.
CREATE TABLE extraction_runs (
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    engine_version INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('signals', 'complete', 'ai_failed')),
    model TEXT,
    signals_count INTEGER NOT NULL DEFAULT 0 CHECK (signals_count >= 0),
    requirements_kept INTEGER NOT NULL DEFAULT 0 CHECK (requirements_kept >= 0),
    -- Items the schema rejected, and items whose quote is not in the posting (ADR-022).
    dropped_malformed INTEGER NOT NULL DEFAULT 0 CHECK (dropped_malformed >= 0),
    dropped_unsupported INTEGER NOT NULL DEFAULT 0 CHECK (dropped_unsupported >= 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (job_id, engine_version)
);

-- A requirement the posting states. The quote is the verbatim text from jd_text at char_offset.
CREATE TABLE job_requirements (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    engine_version INTEGER NOT NULL,
    level TEXT NOT NULL CHECK (level IN ('must', 'nice')),
    skill TEXT NOT NULL CHECK (length(skill) > 0),
    years INTEGER CHECK (years IS NULL OR (years >= 0 AND years <= 40)),
    quote TEXT NOT NULL CHECK (length(quote) > 0),
    char_offset INTEGER NOT NULL CHECK (char_offset >= 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_job_requirements_job ON job_requirements (job_id, engine_version);
