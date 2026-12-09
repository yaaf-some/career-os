-- ADR-024 step 2: the fact bank and the honesty rules (ADR-022), as data.
-- Backward compatible: only adds tables.

CREATE TABLE facts (
    id TEXT PRIMARY KEY NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Append-only versions of each fact. The newest version is current.
CREATE TABLE fact_versions (
    id TEXT PRIMARY KEY NOT NULL,
    fact_id TEXT NOT NULL REFERENCES facts (id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK (version >= 1),
    statement TEXT NOT NULL CHECK (length(statement) > 0),
    source_ref TEXT,
    tags_json TEXT NOT NULL DEFAULT '[]',
    kind TEXT NOT NULL CHECK (kind IN ('production', 'project', 'lab', 'wip')),
    status TEXT NOT NULL CHECK (status IN ('verified', 'draft', 'wip', 'tbd')),
    -- Which kinds of document may cite it; scoring needs 'scoring' (ADR-024).
    allowed_uses_json TEXT NOT NULL DEFAULT '[]',
    retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1)),
    retired_reason TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (fact_id, version),
    CHECK (retired = 0 OR (retired_reason IS NOT NULL AND length(retired_reason) > 0))
);

CREATE TRIGGER trg_fact_versions_no_update BEFORE UPDATE ON fact_versions
BEGIN
    SELECT RAISE(ABORT, 'fact_versions is append-only');
END;

CREATE VIEW facts_current AS
SELECT v.*
FROM fact_versions v
WHERE v.version = (SELECT max(x.version) FROM fact_versions x WHERE x.fact_id = v.fact_id);

-- Rules the draft validator reads. Data, so a new rule needs no code release.
CREATE TABLE claim_rules (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('banned_number', 'retired_claim', 'no_verb_upgrade', 'number_not_for_project')),
    pattern TEXT NOT NULL CHECK (length(pattern) > 0),
    -- A project or fact id the rule is limited to; NULL applies everywhere.
    scope TEXT,
    note TEXT,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Answering a question is how a fact is created.
CREATE TABLE open_questions (
    id TEXT PRIMARY KEY NOT NULL,
    question TEXT NOT NULL CHECK (length(question) > 0),
    answer TEXT,
    answered_at TEXT,
    produced_fact_ids_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CHECK ((answer IS NULL) = (answered_at IS NULL))
);
