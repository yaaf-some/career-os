-- EVO-27b: Final Google OAuth and write-guard teardown.
-- Leaf tables only: NEVER drop or rebuild parent tables (`jobs`, `applications`) under PRAGMA foreign_keys = ON.

DROP TABLE IF EXISTS oauth_tokens;
DROP TABLE IF EXISTS outside_writes;

-- Rebuild leaf table `email_drafts` without `gmail_draft_id`.
CREATE TABLE email_drafts_new (
    id TEXT PRIMARY KEY NOT NULL,
    application_id TEXT NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
    to_email TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    confirmed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    imap_uid INTEGER,
    imap_message_id TEXT,
    in_reply_to TEXT
);

INSERT INTO email_drafts_new (
    id, application_id, to_email, subject, body, confirmed, updated_at, imap_uid, imap_message_id, in_reply_to
)
SELECT id, application_id, to_email, subject, body, confirmed, updated_at, imap_uid, imap_message_id, in_reply_to
FROM email_drafts;

DROP TABLE email_drafts;
ALTER TABLE email_drafts_new RENAME TO email_drafts;
CREATE UNIQUE INDEX uq_email_drafts_application_id ON email_drafts (application_id);

DELETE FROM sync_cursors WHERE cursor_key = 'google_oauth_state';
DELETE FROM settings WHERE key IN (
    'google_drive_output_folder_id',
    'google_drive_projects_folder_id',
    'drive_output_folder_name'
);
