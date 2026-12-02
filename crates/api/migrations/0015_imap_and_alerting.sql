-- EVO-27a: IMAP mail threads, draft metadata, sync_runs types, Web Push subscriptions, and alert delivery deduplication.
-- Leaf tables only: NEVER drop or rebuild parent tables (`jobs`, `applications`) under PRAGMA foreign_keys = ON.

-- 1. Rename `gmail_threads` -> `mail_threads`, refresh indexes, and add IMAP columns.
ALTER TABLE gmail_threads RENAME TO mail_threads;

DROP INDEX IF EXISTS uq_gmail_threads_thread_id;
DROP INDEX IF EXISTS idx_gmail_threads_needs_reply;
DROP INDEX IF EXISTS idx_gmail_threads_application_id;

CREATE UNIQUE INDEX IF NOT EXISTS uq_mail_threads_thread_id ON mail_threads (thread_id);
CREATE INDEX IF NOT EXISTS idx_mail_threads_needs_reply ON mail_threads (needs_reply);
CREATE INDEX IF NOT EXISTS idx_mail_threads_application_id ON mail_threads (application_id);

ALTER TABLE mail_threads ADD COLUMN message_id TEXT;
ALTER TABLE mail_threads ADD COLUMN imap_uid INTEGER;
ALTER TABLE mail_threads ADD COLUMN mailbox TEXT;
ALTER TABLE mail_threads ADD COLUMN in_reply_to TEXT;
ALTER TABLE mail_threads ADD COLUMN references_header TEXT;
ALTER TABLE mail_threads ADD COLUMN provider TEXT NOT NULL DEFAULT 'imap';

-- Tag any pre-existing Gmail-synced rows while keeping 'imap' as the default for new rows.
UPDATE mail_threads SET provider = 'gmail_legacy';

-- 2. Extend leaf table `email_drafts` with IMAP draft tracking (keep `gmail_draft_id` until EVO-27b).
ALTER TABLE email_drafts ADD COLUMN imap_uid INTEGER;
ALTER TABLE email_drafts ADD COLUMN imap_message_id TEXT;
ALTER TABLE email_drafts ADD COLUMN in_reply_to TEXT;

-- 3. Rebuild leaf table `sync_runs` (0006/0011 pattern) to include 'mail_sync' and 'digest_send'.
CREATE TABLE sync_runs_new (
    id TEXT PRIMARY KEY NOT NULL,
    run_type TEXT NOT NULL CHECK (run_type IN (
        'ats_scan',
        'social_scan',
        'gmail_sync',
        'mail_sync',
        'digest_send',
        'tier1_score',
        'manual_ingest'
    )),
    status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'partial', 'failed')),
    items_fetched INTEGER NOT NULL DEFAULT 0,
    items_ingested INTEGER NOT NULL DEFAULT 0,
    items_filtered INTEGER NOT NULL DEFAULT 0,
    items_errored INTEGER NOT NULL DEFAULT 0,
    meta_json TEXT,
    error_message TEXT,
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    finished_at TEXT
);

INSERT INTO sync_runs_new (
    id, run_type, status, items_fetched, items_ingested, items_filtered, items_errored, meta_json, error_message, started_at, finished_at
)
SELECT id, run_type, status, items_fetched, items_ingested, items_filtered, items_errored, meta_json, error_message, started_at, finished_at
FROM sync_runs;

DROP TABLE sync_runs;
ALTER TABLE sync_runs_new RENAME TO sync_runs;
CREATE INDEX idx_sync_runs_type_started ON sync_runs (run_type, started_at);

-- 4. Browser Web Push subscriptions (Tier 2 alerting).
CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    device_label TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    last_used_at TEXT,
    failure_count INTEGER NOT NULL DEFAULT 0
);

-- 5. Cross-restart deduplication for Web Push and SMTP morning digest deliveries.
CREATE TABLE IF NOT EXISTS alert_deliveries (
    id TEXT PRIMARY KEY NOT NULL,
    channel TEXT NOT NULL CHECK (channel IN ('web_push', 'smtp_digest')),
    event_key TEXT NOT NULL,
    sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (channel, event_key)
);

CREATE INDEX IF NOT EXISTS idx_alert_deliveries_sent_at ON alert_deliveries (sent_at);
