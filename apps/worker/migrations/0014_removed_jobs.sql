-- Removing a job from the list (2026-12-10). Nothing is deleted: a removed job keeps its row,
-- score and history, so Undo (or a later scan that finds the posting again) can bring it back.
--
-- A removed job has `archived_at` set (the lists, Today, scoring and extraction already skip
-- archived rows) and `removed_reason` set:
--   'owner' the owner removed it from the sheet.
--   'gone'  a complete scan of its board no longer lists the posting.
-- Because the row stays, a rescan finds its canonical key and never inserts it again.

ALTER TABLE jobs ADD COLUMN removed_reason TEXT
    CHECK (removed_reason IS NULL OR removed_reason IN ('owner', 'gone'));

CREATE INDEX idx_jobs_removed ON jobs (removed_reason) WHERE removed_reason IS NOT NULL;
