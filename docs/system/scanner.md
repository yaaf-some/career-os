# Job scanners

The in-process Rust scanner (`crates/api/src/scanner/`), posting guard, and job scanning ([ADR-006](../adr/ADR-006-in-process-scanner.md)).

> Code facts here were updated for the `rust-scanner-cutover` (Node `scanner/` sidecar retired). Index: [README.md](README.md).

## In-process scanner (`crates/api/src/scanner/`)

`crates/api/src/scanner/` is an in-process Rust scanner for Greenhouse, Ashby, Lever, Paylocity, and any page with `JobPosting` ld+json ([ADR-006](../adr/ADR-006-in-process-scanner.md)). It handles scheduled scans, manual `POST /api/sources/scan` runs, per-posting description fetches, and the nightly discovery board probe (`discovery/probe.rs`, `scan_board`).

A Greenhouse board over the body cap with `content=true` is listed again without it, and cities hidden behind "Hybrid" and the like come from `/offices` (best effort). Those postings have no description until the posting-detail fetch.


- **Sources:** each scan entry carries a `ref`, echoed as `sourceRef`, so two sources with one company name stay separate. A failed scanner request marks the run and its sources failed. The Ashby embedded board is opt-in per source (`options_json`). Saved searches only open X, Google or LinkedIn in the browser.

- **Posting guard:** scanner ingest stores guard flags for flagged postings in `jobs.guard_flags_json`, shown on the Fit tab. Pasted and per-job fetched text is sanitized but stores no flags.

- **Job scanning:** `POST /api/sources/scan` and the 3-day schedule run all enabled sources through `state.board_scanner` (`Scanner::scan_boards`) and `scanner::pipeline::process_raw_jobs`. The pipeline applies the posting guard and target title, location, and experience filters (45-day max age). Only accepted postings are ingested; rejected ones are logged in `filtered_audit` and shown on the Sources page, where one can be added anyway.

- **Job descriptions (JOB-13):** after filtering, `Scanner::fetch_postings` fetches bodies for accepted postings that a board listed without one, and `posting_guard::guard_posting` sanitizes both fetched and pasted descriptions before storage. The API exposes `POST /api/jobs/{id}/fetch-description`, `PUT /api/jobs/{id}/description` and `POST /api/jobs/backfill-descriptions`. A rescan fills an empty description, or extends one cut at the old 4,000-character cap when the new text starts the same way, so a pasted description is kept (limit now 20,000). When a waiting job gains its first description it returns to scoring. Jobs the AI skipped without a description are only counted unless the backfill request sets `rescore_ai_skipped`.
