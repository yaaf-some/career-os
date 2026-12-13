-- The posting guard (docs/trust.md section 2). Forward-only; data is kept.
-- SQLite cannot change a CHECK constraint in place, so extraction_runs is rebuilt. Nothing
-- references extraction_runs, so the rebuild is safe under foreign keys.
-- Adds status 'guarded' (a high-severity flag skipped the model step) and guard_flags: the
-- flag kinds only, as a JSON array. Never the flagged text.

CREATE TABLE extraction_runs_new (
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    engine_version INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('signals', 'guarded', 'complete', 'ai_failed')),
    model TEXT,
    signals_count INTEGER NOT NULL DEFAULT 0 CHECK (signals_count >= 0),
    requirements_kept INTEGER NOT NULL DEFAULT 0 CHECK (requirements_kept >= 0),
    dropped_malformed INTEGER NOT NULL DEFAULT 0 CHECK (dropped_malformed >= 0),
    dropped_unsupported INTEGER NOT NULL DEFAULT 0 CHECK (dropped_unsupported >= 0),
    guard_flags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(guard_flags)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (job_id, engine_version)
);

INSERT INTO extraction_runs_new (
    job_id, engine_version, status, model, signals_count, requirements_kept,
    dropped_malformed, dropped_unsupported, created_at, updated_at
)
SELECT
    job_id, engine_version, status, model, signals_count, requirements_kept,
    dropped_malformed, dropped_unsupported, created_at, updated_at
FROM extraction_runs;

DROP TABLE extraction_runs;

ALTER TABLE extraction_runs_new RENAME TO extraction_runs;
