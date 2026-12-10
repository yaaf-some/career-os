-- One-off data fix (owner said yes, 2026-12-10). The earlier app's import carried 127 job-board
-- postings as 'skipped' that this app never passed: none was scored, and no pass was made here.
-- They go back to 'pending_triage' so this app's own rules (match under 65, outside the area) decide
-- what shows. Manually added jobs are left alone. Nothing is deleted.
--
-- Undo: the ids and their old status are kept in restored_imported_passes. To put them back:
--   UPDATE jobs SET triage_status = 'skipped'
--   WHERE id IN (SELECT job_id FROM restored_imported_passes);
-- or restore the D1 bookmark Deploy records before this migration (docs/runbooks/d1-restore.md).

CREATE TABLE restored_imported_passes (
    job_id TEXT PRIMARY KEY NOT NULL REFERENCES jobs(id),
    previous_status TEXT NOT NULL,
    restored_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO restored_imported_passes (job_id, previous_status)
SELECT j.id, j.triage_status
FROM jobs j
WHERE j.triage_status = 'skipped'
  AND j.source_type = 'ats_board'
  AND j.fit_score IS NULL
  AND j.created_at < '2026-12-01'
  AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id);

UPDATE jobs
SET triage_status = 'pending_triage',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id IN (SELECT job_id FROM restored_imported_passes);
