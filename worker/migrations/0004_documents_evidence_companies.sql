-- ADR-024 step 3: documents (ADR-023), evidence (ADR-022) and companies.
-- Backward compatible: only adds tables. Document bodies live in R2; D1 holds metadata.

CREATE TABLE documents (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (length(kind) > 0),
    job_id TEXT REFERENCES jobs (id) ON DELETE SET NULL,
    state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'approved', 'exported', 'superseded')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_documents_job_id ON documents (job_id);

-- Append-only: an edit is a new version.
CREATE TABLE document_versions (
    id TEXT PRIMARY KEY NOT NULL,
    document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK (version >= 1),
    r2_key TEXT NOT NULL CHECK (length(r2_key) > 0),
    content_hash TEXT NOT NULL CHECK (length(content_hash) > 0),
    -- The fact ids the version cites, so a claim can be traced to its evidence.
    cited_fact_ids_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (document_id, version)
);

CREATE TRIGGER trg_document_versions_no_update BEFORE UPDATE ON document_versions
BEGIN
    SELECT RAISE(ABORT, 'document_versions is append-only');
END;

-- One row per artifact: what it shows and, deliberately, what it does not.
CREATE TABLE evidence (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL CHECK (length(title) > 0),
    shows TEXT NOT NULL,
    does_not_show TEXT NOT NULL,
    url TEXT,
    dated_at TEXT,
    status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'built', 'published')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- One row per employer, replacing a folder of text files.
CREATE TABLE companies (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL CHECK (length(name) > 0),
    notes TEXT,
    researched_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX uq_companies_name ON companies (name COLLATE NOCASE);
