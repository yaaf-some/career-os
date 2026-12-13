-- Aggregator feeds for discovery (2026-12-10): Remote OK, Remotive, We Work Remotely, Hacker News
-- "Who is hiring?", Adzuna and USAJOBS (worker/src/discovery/feeds.ts).
-- Backward compatible: inserts rows only.
--
-- Policy rows ship DISABLED with terms_status = 'unclear', like every provider before them: nothing
-- is fetched until the owner reads the terms and opens the provider (docs/runbooks/discovery.md §1).
-- Daily caps follow each feed's stated limit where it has one (Remotive: 4 calls a day).
INSERT INTO source_policy (id, provider, board, enabled, terms_status, daily_cap, attribution, bulk_storage_allowed)
VALUES
  ('policy-remoteok', 'remoteok', '', 0, 'unclear', 24,
   'Remote OK public API, https://remoteok.com/api (link back to Remote OK and name it as the source)', 0),
  ('policy-remotive', 'remotive', '', 0, 'unclear', 4,
   'Remotive public API, https://remotive.com/api/remote-jobs (at most 4 calls a day; link back to Remotive)', 0),
  ('policy-weworkremotely', 'weworkremotely', '', 0, 'unclear', 24,
   'We Work Remotely category RSS feeds, https://weworkremotely.com', 0),
  ('policy-hn-hiring', 'hn_hiring', '', 0, 'unclear', 20,
   'Hacker News "Who is hiring?" threads through the Algolia HN Search API, https://hn.algolia.com/api', 0),
  ('policy-adzuna', 'adzuna', '', 0, 'unclear', 25,
   'Adzuna API, https://developer.adzuna.com (needs the owner''s app id and key)', 0),
  ('policy-usajobs', 'usajobs', '', 0, 'unclear', 50,
   'USAJOBS Search API, https://developer.usajobs.gov (needs the owner''s API key)', 0);

-- One source per feed (and per category where the feed has them). These name public feeds, not the
-- owner: no personal data. Each is switched on here, and still fetches nothing until its provider's
-- policy row is opened. Search terms default to the role families in feeds.ts; a source can set its
-- own in options_json, e.g. {"terms": ["platform engineer"], "query": "devops"}.
INSERT INTO sources (id, company, provider, careers_url, board_id, enabled)
VALUES
  ('feed-remoteok', 'Remote OK', 'remoteok', 'https://remoteok.com/', 'all', 1),
  ('feed-remotive-devops', 'Remotive: DevOps', 'remotive', 'https://remotive.com/', 'devops', 1),
  ('feed-remotive-software', 'Remotive: Software', 'remotive', 'https://remotive.com/', 'software-dev', 1),
  ('feed-remotive-support', 'Remotive: Customer support', 'remotive', 'https://remotive.com/', 'customer-support', 1),
  ('feed-wwr-devops', 'We Work Remotely: DevOps', 'weworkremotely', 'https://weworkremotely.com/', 'remote-devops-sysadmin-jobs', 1),
  ('feed-wwr-support', 'We Work Remotely: Customer support', 'weworkremotely', 'https://weworkremotely.com/', 'remote-customer-support-jobs', 1),
  ('feed-wwr-backend', 'We Work Remotely: Back end', 'weworkremotely', 'https://weworkremotely.com/', 'remote-back-end-programming-jobs', 1),
  ('feed-hn-hiring', 'Hacker News: Who is hiring?', 'hn_hiring', 'https://news.ycombinator.com/submitted?id=whoishiring', 'all', 1),
  ('feed-adzuna', 'Adzuna', 'adzuna', 'https://www.adzuna.com/', 'all', 1),
  ('feed-usajobs', 'USAJOBS', 'usajobs', 'https://www.usajobs.gov/', 'all', 1);
