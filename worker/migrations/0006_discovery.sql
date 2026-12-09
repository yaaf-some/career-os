-- ADR-025 discovery: provider-level collection policy and queue priority.
-- Backward compatible: adds one column with a default and inserts policy rows.

-- High-priority tasks ("Scan now") are claimed before the daily ones.
ALTER TABLE fetch_tasks ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;

-- One row per provider (board = ''), never per company. Shipped DISABLED: the terms of
-- each provider's public job-board API had not been read when this was written
-- (terms_status = 'unclear'). The owner reads the terms, then sets terms_status = 'read'
-- and enabled = 1 (docs/runbooks/discovery.md). The CHECK in 0005 forbids 'forbidden' + enabled.
INSERT INTO source_policy (id, provider, board, enabled, terms_status, daily_cap, attribution, bulk_storage_allowed)
VALUES
  ('policy-greenhouse', 'greenhouse', '', 0, 'unclear', 200,
   'Greenhouse Job Board API, documented at https://docs.greenhouse.io/job-board.html', 0),
  ('policy-lever', 'lever', '', 0, 'unclear', 200,
   'Lever Postings API, documented at https://github.com/lever/postings-api', 0),
  ('policy-ashby', 'ashby', '', 0, 'unclear', 200,
   'Ashby public job posting API, documented at https://developers.ashbyhq.com/docs/public-job-posting-api', 0);
