-- EVO-25: built-in live docs editor, edited tailor versions, and local project doc digests.
ALTER TABLE tailor_runs ADD COLUMN edited_resume_md TEXT;
ALTER TABLE tailor_runs ADD COLUMN edited_cover_letter_md TEXT;
ALTER TABLE tailor_runs ADD COLUMN updated_at TEXT;

CREATE TABLE IF NOT EXISTS project_doc_digests (
    slug TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    source_sha256 TEXT NOT NULL,
    digest_md TEXT NOT NULL,
    triage_digest TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
