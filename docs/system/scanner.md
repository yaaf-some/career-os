# Job scanners

The Node scanner sidecar, the in-process Rust scanner, shadow comparison and job scanning (EVO-7, EVO-8).

> Code facts here were checked against `crates/api`, `web/` and `scanner/` when this file was split out of `docs/architecture.md`. Index: [README.md](README.md).

## In-process scanner (EVO-7)

`crates/api/src/scanner/` is a Rust scanner for Greenhouse, Ashby, Lever, Paylocity and any page with `JobPosting` ld+json ([ADR-006](../adr/ADR-006-in-process-scanner.md)). **Job scans and description fetches still use the `scanner` sidecar until EVO-8.** The module's output has no posting guard, so nothing may save its postings before EVO-8. Its one live caller is the nightly discovery board probe (`discovery/probe.rs`, `scan_board`), which stores counts and board proposals only, never posting text.

A Greenhouse board over the body cap with `content=true` is listed again without it, and cities hidden behind "Hybrid" and the like come from `/offices` (best effort). Those postings have no description until the posting-detail fetch.

The `--scan-shadow` host command also calls it, to compare it with the sidecar; that command goes with the sidecar in EVO-08 (EVO-9 is folded into it). It opens one database read-only, sends the enabled sources to both, and prints counts per provider. It runs in the app container, which is where the sidecar can be reached:

```bash
# Only after an owner-approved deploy, with a database backup taken first.
docker compose -p career-os exec app /app/career-os-api --scan-shadow
```

- `--db <user id>` reads another household user's database (ids: `--list-dbs`). The default is the admin's.
- `--verbose` adds one line per board, with company names and errors. Keep that output in your terminal: only provider totals may go on a pull request.
- `lost-boards` counts boards the sidecar reads and the Rust scanner can't. `only-node` and `only-rust` count postings one side found; boards change, so one rerun is fair.
- Title and location are compared for every posting both sides found. Work model, date and description are compared only where the sidecar accepted the posting under its default filters.
- Expect `date` differences on Greenhouse, Ashby and Lever. The Rust scanner reads their posting dates correctly. The sidecar drops them: its providers pass `postedAt` as a number, which `toIsoOrNull` turns into `null`, so live jobs from these boards have no `posted_at` and no age cutoff. EVO-8's switch-over fixes this.


- **Sources:** each scan entry carries a `ref`, echoed as `sourceRef`, so two sources with one company name stay separate. A failed scanner request marks the run and its sources failed. The Ashby embedded board is opt-in per source (`options_json`). Saved searches only open X, Google or LinkedIn in the browser.

- **Posting guard:** scanner ingest stores guard flags for flagged postings in `jobs.guard_flags_json`, shown on the Fit tab. Pasted and per-job fetched text is sanitized but stores no flags.

- **Job scanning:** `POST /api/sources/scan` and the 3-day schedule send all enabled sources to the scanner sidecar (`SCANNER_URL`, `/scan/ats`). The sidecar applies its provider registry, posting guard and target title, location and experience filters (45-day max age). Only accepted postings are ingested; rejected ones are logged in `filtered_audit` and shown on the Sources page, where one can be added anyway. Without the sidecar, scans return 503 rather than ingest unfiltered postings.

- **Job descriptions (JOB-13):** after filtering, the sidecar fetches bodies only for accepted postings that a board listed without one (Greenhouse boards over the size cap), then filters again. `POST /fetch/postings` resolves a saved posting URL to a Greenhouse, Lever or Ashby board and id; `POST /sanitize` runs pasted text through the posting guard. The API exposes `POST /api/jobs/{id}/fetch-description`, `PUT /api/jobs/{id}/description` and `POST /api/jobs/backfill-descriptions`. A rescan fills an empty description, or extends one cut at the old 4,000-character cap when the new text starts the same way, so a pasted description is kept (limit now 20,000). When a waiting job gains its first description it returns to scoring. Jobs the AI skipped without a description are only counted unless the backfill request sets `rescore_ai_skipped`.
