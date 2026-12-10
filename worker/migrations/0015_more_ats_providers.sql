-- More company job boards for discovery (2026-12-10): SmartRecruiters, Workable and Recruitee.
-- Backward compatible: inserts one policy row per provider and nothing else.
--
-- Like 0006, each row ships DISABLED with terms_status = 'unclear'. Nothing is queued or fetched
-- for a provider until the owner reads its terms and sets terms_status = 'read' and enabled = 1
-- (docs/runbooks/discovery.md, section 1).
INSERT INTO source_policy (id, provider, board, enabled, terms_status, daily_cap, attribution, bulk_storage_allowed)
VALUES
  ('policy-smartrecruiters', 'smartrecruiters', '', 0, 'unclear', 200,
   'SmartRecruiters Posting API, documented at https://developers.smartrecruiters.com/docs/posting-api', 0),
  ('policy-workable', 'workable', '', 0, 'unclear', 200,
   'Workable careers-page widget feed (not in Workable''s API reference; best effort), https://apply.workable.com', 0),
  ('policy-recruitee', 'recruitee', '', 0, 'unclear', 200,
   'Recruitee Careers Site API, documented at https://docs.recruitee.com/reference/offers (company token required from 2027-02-10)', 0);
