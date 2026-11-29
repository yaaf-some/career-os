# Integration fixes

- Scanner ingest now stores posting-guard flags in `jobs.guard_flags_json`, only for flagged postings, so the Fit tab warning can show. Jobs ingested earlier have no stored flags. Pasted and per-job fetched descriptions still store none.
- A re-scan or backfill replaces a 3,900–4,000 character description only when the new text starts with the same text (whitespace and bullets ignored), so a pasted description is kept.
- A scoring batch drops a score if the description changed while the model was reading it, and ignores job ids it did not send.
- Skip on a job the AI had already skipped records a `triage` event, so "include skipped" rescore leaves it alone.
- Archived jobs are filtered by units 1 (tracker) and 9 (Today).
