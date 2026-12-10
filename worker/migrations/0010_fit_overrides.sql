-- "The filter was wrong" (ADR-015: a drop names its rule, and the owner can overrule it).
-- Forward-only and backward compatible: one new table.

-- One row per job the owner pulled back out of the filtered pile. While it exists, the
-- scoring run scores the job with its gates off, so it ranks by its parts like any other.
-- Deleting the row (putting the filter back) lets the gates apply again on the next run.
CREATE TABLE fit_overrides (
    job_id TEXT PRIMARY KEY NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    -- The gate that had dropped it, kept for the record.
    rule TEXT NOT NULL CHECK (length(rule) > 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
