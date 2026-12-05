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
