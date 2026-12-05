# EVO-18 · AI-led discovery

**Phase:** 1 · **Status:** open · **Blocked by:** EVO-08 (for PR 6+) · **Blocks:** EVO-19, EVO-20

## Why
The app only sees boards you already added. Discovery is what turns it from a tracker into a search: the
local model proposes searches and companies, code fetches legally, the model reads and extracts.

## Done when
- [ ] Nightly run: the model plans queries and companies from the targets file and triage outcomes; code fetches through the guarded client under the deny list, robots.txt and per-site pacing.
- [ ] Sources live: self-hosted SearXNG, Common Crawl ATS index + board probe, aggregator APIs (Adzuna, Arbeitnow, Himalayas), HN "Who is Hiring".
- [ ] Everything found is untrusted data, passes the posting guard, and arrives as a *suggestion* — never auto-added.
- [ ] Per-source quality counts feed EVO-19.
- [ ] Job-alert mail (A3) waits on the posting guard and hits, plus `--alert-mail-check`.

## Where it lives
- `crates/api/src/discovery/` — ats_index, probe, runner, sources, policy, store, filter, years
- `crates/api/src/scanner/http.rs` — the guarded client
- `docker-compose.yml` — SearXNG

## Verify
```bash
cargo test -p career-os-api discovery
```
Plus a dry run against the live sources reporting postings found per source and what the gates dropped.

## Notes
- PRs 1–5 are in (ATS index, board probe, discovered approval queue). PR 6+ is the guard and hits.
- No logins, no cookies, no browser automation. Remotive and Telegram are excluded by their terms.
- `spec.md` (48 KB) and `plan.md` (38 KB) are the full proposal; read the section you need, not the whole file.

## On trend (Dec 2026)

- **Common Crawl's CDX index is monthly and pinnable.** Archives run to `CC-MAIN-2026-47` (November 2026);
  pin one archive per scan cycle and refresh on a schedule rather than querying "latest" — it makes results
  reproducible.
- **JSON-LD `schema.org/JobPosting` is the generic reader.** It covers far more than a bespoke scraper and is
  what most career pages already emit.
- **ATS JSON APIs first, HTML never if avoidable.** Greenhouse/Ashby/Lever boards are public JSON; the HTML
  path should be the fallback for companies without one.
- **Record the terms decision per host.** A `policy` table with the date, what was read and the verdict is
  unusual and it is the difference between "we scrape" and "we decided, in writing, what is allowed".
- **RSS and sitemaps for the long tail.** Engineering blogs and small companies publish both; they are
  cheaper and more polite than crawling.
- **SSRF is the real risk, not rate limits.** DNS-pinned resolution, no redirects, private-range blocking —
  keep all three, and test them.
