-- EVO-10: local-only AI (Ollama) and its harness.
-- The three tables below are leaves (nothing references them), rebuilt with the
-- 0006 pattern so their tier CHECK also allows 'local'. Old rows are kept as history.

-- evaluations: tier may be 'local'.
CREATE TABLE evaluations_new (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    tier TEXT NOT NULL CHECK (tier IN ('fast', 'balanced', 'deep', 'local')),
    model TEXT NOT NULL,
    overall_score REAL,
    archetype TEXT,
    blocks_json TEXT,
    report_md TEXT,
    rubric_score REAL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    provider TEXT
);
INSERT INTO evaluations_new (
    id, job_id, tier, model, overall_score, archetype, blocks_json, report_md, rubric_score, created_at, provider
)
SELECT id, job_id, tier, model, overall_score, archetype, blocks_json, report_md, rubric_score, created_at, provider
FROM evaluations;
DROP TABLE evaluations;
ALTER TABLE evaluations_new RENAME TO evaluations;
CREATE INDEX idx_evaluations_job_id ON evaluations (job_id);
CREATE INDEX idx_evaluations_job_tier ON evaluations (job_id, tier);

-- ai_usage_events: the audit row gains task, outcome, prompt version and thinking.
-- No CHECK on the new columns, so adding an outcome never needs another rebuild.
CREATE TABLE ai_usage_events_new (
    id TEXT PRIMARY KEY NOT NULL,
    tier TEXT NOT NULL CHECK (tier IN ('fast', 'balanced', 'deep', 'local')),
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    prompt_tokens INTEGER,
    completion_tokens INTEGER,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    success INTEGER NOT NULL DEFAULT 1,
    error_message TEXT,
    job_id TEXT REFERENCES jobs (id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    cost_usd REAL,
    task TEXT,
    outcome TEXT,
    prompt_version TEXT,
    think INTEGER
);
INSERT INTO ai_usage_events_new (
    id, tier, provider, model, prompt_tokens, completion_tokens, latency_ms, success, error_message, job_id, created_at, cost_usd,
    outcome
)
SELECT id, tier, provider, model, prompt_tokens, completion_tokens, latency_ms, success, error_message, job_id, created_at, cost_usd,
    CASE WHEN success = 1 THEN 'ok' ELSE 'error' END
FROM ai_usage_events;
DROP TABLE ai_usage_events;
ALTER TABLE ai_usage_events_new RENAME TO ai_usage_events;
CREATE INDEX idx_ai_usage_events_created_at ON ai_usage_events (created_at);
CREATE INDEX idx_ai_usage_events_tier ON ai_usage_events (tier);

-- tailor_runs: a version can exist before its Docs (grounding flags), so the
-- artifact ids are nullable and the titles are kept on the run.
CREATE TABLE tailor_runs_new (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    tier TEXT NOT NULL CHECK (tier IN ('fast', 'balanced', 'deep', 'local')),
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    resume_artifact_id TEXT REFERENCES drive_artifacts (id) ON DELETE CASCADE,
    cover_artifact_id TEXT REFERENCES drive_artifacts (id) ON DELETE CASCADE,
    resume_md TEXT NOT NULL,
    cover_letter_md TEXT NOT NULL,
    grounded_bullets_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    instructions TEXT,
    label TEXT,
    resume_title TEXT,
    cover_letter_title TEXT,
    grounding_flags_json TEXT,
    prompt_version TEXT
);
INSERT INTO tailor_runs_new (
    id, job_id, tier, provider, model, resume_artifact_id, cover_artifact_id, resume_md, cover_letter_md,
    grounded_bullets_json, created_at, instructions, label
)
SELECT id, job_id, tier, provider, model, resume_artifact_id, cover_artifact_id, resume_md, cover_letter_md,
    grounded_bullets_json, created_at, instructions, label
FROM tailor_runs;
DROP TABLE tailor_runs;
ALTER TABLE tailor_runs_new RENAME TO tailor_runs;
CREATE INDEX idx_tailor_runs_job_id ON tailor_runs (job_id, created_at);

-- Response cache, per user database. Never used for tailoring.
CREATE TABLE ai_cache (
    key TEXT PRIMARY KEY NOT NULL,
    task TEXT NOT NULL,
    response_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX idx_ai_cache_created_at ON ai_cache (created_at);

-- Fact bank: the tailoring dossier split into facts with stable ids.
CREATE TABLE profile_facts (
    id TEXT PRIMARY KEY NOT NULL,
    source_file TEXT NOT NULL,
    section TEXT NOT NULL,
    text TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'fact',
    position INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);
CREATE VIRTUAL TABLE profile_facts_fts USING fts5(fact_id UNINDEXED, section, text);
