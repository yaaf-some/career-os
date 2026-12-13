-- Job-alert emails (2026-12-10): LinkedIn, Indeed and Glassdoor alerts the owner forwards to the
-- app's address. Backward compatible: adds one table.
--
-- The email handler only stores the message (it has little CPU to spare); the frequent Cron reads
-- one message at a time (worker/src/mail/). The raw message is dropped once it is parsed: only the
-- finds (link, title, company, place) are kept, and each goes through the same intake as a job the
-- owner adds (dedupe, location rule, `via:` tag).
CREATE TABLE inbound_mail (
    id TEXT PRIMARY KEY NOT NULL,
    received_at TEXT NOT NULL,
    site TEXT NOT NULL CHECK (site IN ('linkedin', 'indeed', 'glassdoor')),
    subject TEXT,
    raw TEXT,
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'parsed', 'done', 'failed')),
    finds_json TEXT,
    next_index INTEGER NOT NULL DEFAULT 0 CHECK (next_index >= 0),
    found INTEGER NOT NULL DEFAULT 0,
    added INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_inbound_mail_status ON inbound_mail (status, received_at);
