-- Tailoring storage (ADR-026, slice 2): templates, settings and drafts. Forward-only and additive:
-- it only adds tables, a view and triggers.

-- The owner's templates. Append-only, like fact_versions: a new version is a new row, and a row
-- is never changed or removed. One family per role (ADR-021) plus the default.
CREATE TABLE tailor_templates (
    id TEXT PRIMARY KEY NOT NULL,
    family TEXT NOT NULL CHECK (family IN ('default', 'platform', 'customer_facing')),
    version INTEGER NOT NULL CHECK (version >= 1),
    text TEXT NOT NULL CHECK (length(text) > 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (family, version)
);

CREATE TRIGGER trg_tailor_templates_no_update BEFORE UPDATE ON tailor_templates
BEGIN
    SELECT RAISE(ABORT, 'tailor_templates is append-only');
END;

CREATE TRIGGER trg_tailor_templates_no_delete BEFORE DELETE ON tailor_templates
BEGIN
    SELECT RAISE(ABORT, 'tailor_templates is append-only');
END;

CREATE VIEW tailor_templates_current AS
SELECT t.*
FROM tailor_templates t
WHERE t.version = (SELECT max(x.version) FROM tailor_templates x WHERE x.family = t.family);

-- The owner's settings: one row. Lists are JSON arrays; the baseline keeps the owner's order.
CREATE TABLE tailor_settings (
    id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
    banned_phrases_json TEXT NOT NULL DEFAULT '[]',
    baseline_fact_ids_json TEXT NOT NULL DEFAULT '[]',
    max_bullets INTEGER NOT NULL DEFAULT 4 CHECK (max_bullets BETWEEN 1 AND 12),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- A composed draft. `record_json` is the full record the checker reads (template text, slot
-- values, cited fact versions, bullets, near, gaps, unused), so approval re-checks the stored
-- record and not a rebuilt one. A new compose marks the job's earlier drafts superseded
-- (`superseded = 1`); the current draft is the one that is not superseded.
CREATE TABLE tailor_drafts (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind = 'cover'),
    status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'frozen')),
    superseded INTEGER NOT NULL DEFAULT 0 CHECK (superseded IN (0, 1)),
    template_id TEXT NOT NULL REFERENCES tailor_templates (id),
    template_version INTEGER NOT NULL CHECK (template_version >= 1),
    template_family TEXT NOT NULL CHECK (template_family IN ('default', 'platform', 'customer_facing')),
    text TEXT NOT NULL CHECK (length(text) > 0),
    record_json TEXT NOT NULL CHECK (length(record_json) > 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    approved_at TEXT,
    frozen_at TEXT,
    CHECK (
        (status = 'draft' AND approved_at IS NULL AND frozen_at IS NULL)
        OR (status = 'approved' AND approved_at IS NOT NULL AND frozen_at IS NULL)
        OR (status = 'frozen' AND approved_at IS NOT NULL AND frozen_at IS NOT NULL)
    )
);

CREATE INDEX idx_tailor_drafts_job ON tailor_drafts (job_id, superseded, created_at);

-- A frozen draft (the application was marked sent) is append-only, like fact_versions.
CREATE TRIGGER trg_tailor_drafts_frozen_no_update BEFORE UPDATE ON tailor_drafts
WHEN OLD.status = 'frozen'
BEGIN
    SELECT RAISE(ABORT, 'a frozen tailor draft is append-only');
END;

CREATE TRIGGER trg_tailor_drafts_frozen_no_delete BEFORE DELETE ON tailor_drafts
WHEN OLD.status = 'frozen'
BEGIN
    SELECT RAISE(ABORT, 'a frozen tailor draft is append-only');
END;

-- Freezing is only ever the step after approval (a frozen row is caught by the trigger above).
CREATE TRIGGER trg_tailor_drafts_freeze_needs_approval BEFORE UPDATE ON tailor_drafts
WHEN NEW.status = 'frozen' AND OLD.status = 'draft'
BEGIN
    SELECT RAISE(ABORT, 'only an approved tailor draft can be frozen');
END;
