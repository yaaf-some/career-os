-- ADR-024 step 1: what the scoring engine needs (ADR-015, ADR-021).
-- Forward-only. Backward compatible with the previous Worker: only adds columns and tables.
-- Write budget (ADR-024 rule 3): only the indexes a query needs.

ALTER TABLE jobs ADD COLUMN role_family TEXT
    CHECK (role_family IS NULL OR role_family IN ('platform', 'customer_facing'));
ALTER TABLE jobs ADD COLUMN content_hash TEXT;
ALTER TABLE jobs ADD COLUMN first_seen_at TEXT;
ALTER TABLE jobs ADD COLUMN last_seen_at TEXT;
ALTER TABLE jobs ADD COLUMN closed_at TEXT;
-- Posting liveness. Independent of triage_status, which is the owner's decision.
ALTER TABLE jobs ADD COLUMN state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'closed'));

-- One row per extracted signal. The phrase is verbatim so a person can check it.
CREATE TABLE job_signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (length(kind) > 0),
    phrase TEXT NOT NULL CHECK (length(phrase) > 0),
    char_offset INTEGER NOT NULL CHECK (char_offset >= 0),
    engine_version INTEGER NOT NULL
);
CREATE INDEX idx_job_signals_job_id ON job_signals (job_id);

-- Targeting rules, gate thresholds, weights and the pay floor as one versioned snapshot.
-- Private data: never in git. A fit result records the hash it ran under.
CREATE TABLE config_versions (
    id TEXT PRIMARY KEY NOT NULL,
    config_hash TEXT NOT NULL UNIQUE,
    body TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Append-only: results are never updated. The newest row per job is the current one.
CREATE TABLE fit_results (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    -- Hash of the fact bank (current versions) the result was computed from.
    facts_hash TEXT NOT NULL,
    config_hash TEXT NOT NULL REFERENCES config_versions (config_hash),
    engine_version INTEGER NOT NULL,
    verdict TEXT NOT NULL CHECK (verdict IN ('drop', 'score')),
    primary_rule TEXT,
    -- Integer hundredths, 0 to 10000 (ADR-015: no floats in the arithmetic).
    score INTEGER CHECK (score IS NULL OR (score >= 0 AND score <= 10000)),
    matched_rules_json TEXT,
    parts_json TEXT,
    gaps_json TEXT,
    flags_json TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    -- A drop names its rule and has no score; a scored result has a score and no rule.
    CHECK (
        (verdict = 'drop' AND score IS NULL AND primary_rule IS NOT NULL)
        OR (verdict = 'score' AND score IS NOT NULL AND primary_rule IS NULL)
    )
);
CREATE INDEX idx_fit_results_job_created ON fit_results (job_id, created_at);

CREATE TRIGGER trg_fit_results_no_update BEFORE UPDATE ON fit_results
BEGIN
    SELECT RAISE(ABORT, 'fit_results is append-only');
END;

CREATE VIEW job_current_fit AS
SELECT f.*
FROM fit_results f
WHERE f.rowid = (
    SELECT r.rowid FROM fit_results r
    WHERE r.job_id = f.job_id
    ORDER BY r.created_at DESC, r.rowid DESC
    LIMIT 1
);
