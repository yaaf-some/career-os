# EVO-18 · AI-led discovery

**Phase:** 1 · **Status:** open · **Blocked by:** EVO-08 (for PR 6+) · **Blocks:** EVO-19, EVO-20

## Status (checked 2026-12-06 against `git` and `gh`, not against these docs)

| PR | What | State |
|---|---|---|
| 1a, 1b | Fetch rules; settings and title/level filter | Merged (#75, #77) |
| 2, 2b | API sources and HN in the dry run | Merged (#78, #81) |
| 3 | Storage, nightly runner, queue API | Merged (#88) |
| 4 | ATS index and board probe | Merged (#145) |
| 5 | Web: Discovered queue | Merged (#146) |
| 6 | Job suggestions from API sources and HN | **Blocked** |
| 7–10b | Alert mail, classify/plan, gateway and SearXNG, web pages | **Blocked** behind 6 (7 and 8 also need EVO-10c) |

No EVO-18 PR is open. **Why 6+ is blocked:** PR 6 stores fetched text, which needs EVO-8's posting guard. That
guard does not exist in Rust yet (no Unicode guard module in `crates/api/src`; only the Node sidecar's guard
flags). EVO-8 is open and is itself **blocked by EVO-11**, which is in progress (slices 1, 2, 3a and 3b
merged; shadow wiring, routes, picks, bench and readers remain). Chain: `EVO-11` → `EVO-08` → `EVO-18` PR 6+.

**Nothing unblocked is left to build.** Every checkbox for PRs 1a–5 in `plan.md` is ticked. Still open, and
none of it is code: the live verification for PRs 4 and 5 (a night with counts only, and the by-hand web
check) needs an owner-approved deploy; `evidence/check.md` does not exist yet and is due at close-out;
`.env.example` still says "Nothing is scheduled yet" although a night now makes a run row (left alone: the
owner's call, see PR 3 notes in `plan.md`).

**When EVO-08's guard lands, start with PR 6.** Its first step, from PR 3's notes: move the dry run's
per-source calls into a function the runner shares, and read each user's role (the Adzuna key is the admin's).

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
