-- The daily audit export's hash chain (2026-12-11). Backward compatible: one new table.
--
-- Each UTC day of `audit_log` is written once to the locked R2 bucket (`audit/<day>.jsonl`,
-- worker/src/audit/export.ts). Its first line names the previous day's hash, so every file vouches
-- for the one before it: changing or removing an old row breaks every hash after it. The bucket's
-- lock refuses overwrites and deletes for 400 days (infra/audit.tf). This table is the Worker's own
-- copy of the chain, so the next export knows the last hash without reading the bucket.
CREATE TABLE audit_exports (
    day TEXT PRIMARY KEY NOT NULL CHECK (length(day) = 10),
    object_key TEXT NOT NULL UNIQUE,
    rows INTEGER NOT NULL CHECK (rows >= 0),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    prev_sha256 TEXT CHECK (prev_sha256 IS NULL OR length(prev_sha256) = 64),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
