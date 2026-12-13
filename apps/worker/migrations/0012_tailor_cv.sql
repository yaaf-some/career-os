-- The tailored CV (ADR-027): CV templates, the owner's sections, and CV drafts. Forward-only and
-- additive: new tables, a view and triggers. The cover note's tables are not touched.

-- The owner's CV templates. Append-only, like tailor_templates: a new version is a new row.
CREATE TABLE tailor_cv_templates (
    id TEXT PRIMARY KEY NOT NULL,
    family TEXT NOT NULL CHECK (family IN ('default', 'platform', 'customer_facing')),
    version INTEGER NOT NULL CHECK (version >= 1),
    text TEXT NOT NULL CHECK (length(text) > 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (family, version)
);

CREATE TRIGGER trg_tailor_cv_templates_no_update BEFORE UPDATE ON tailor_cv_templates
BEGIN
    SELECT RAISE(ABORT, 'tailor_cv_templates is append-only');
END;

CREATE TRIGGER trg_tailor_cv_templates_no_delete BEFORE DELETE ON tailor_cv_templates
BEGIN
    SELECT RAISE(ABORT, 'tailor_cv_templates is append-only');
END;

CREATE VIEW tailor_cv_templates_current AS
SELECT t.*
FROM tailor_cv_templates t
WHERE t.version = (SELECT max(x.version) FROM tailor_cv_templates x WHERE x.family = t.family);

-- The owner's sections: one row. A JSON array of {key, factIds, maxBullets}, in the owner's order.
CREATE TABLE tailor_cv_settings (
    id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
    sections_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- A composed CV, with the same life cycle as tailor_drafts: draft, approved, frozen at Applied.
CREATE TABLE tailor_cv_drafts (
    id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'frozen')),
    superseded INTEGER NOT NULL DEFAULT 0 CHECK (superseded IN (0, 1)),
    template_id TEXT NOT NULL REFERENCES tailor_cv_templates (id),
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

CREATE INDEX idx_tailor_cv_drafts_job ON tailor_cv_drafts (job_id, superseded, created_at);

CREATE TRIGGER trg_tailor_cv_drafts_frozen_no_update BEFORE UPDATE ON tailor_cv_drafts
WHEN OLD.status = 'frozen'
BEGIN
    SELECT RAISE(ABORT, 'a frozen tailored CV is append-only');
END;

CREATE TRIGGER trg_tailor_cv_drafts_frozen_no_delete BEFORE DELETE ON tailor_cv_drafts
WHEN OLD.status = 'frozen'
BEGIN
    SELECT RAISE(ABORT, 'a frozen tailored CV is append-only');
END;

CREATE TRIGGER trg_tailor_cv_drafts_freeze_needs_approval BEFORE UPDATE ON tailor_cv_drafts
WHEN NEW.status = 'frozen' AND OLD.status = 'draft'
BEGIN
    SELECT RAISE(ABORT, 'only an approved tailored CV can be frozen');
END;
