# ADR-025: Collection policy, and interchangeable runners

- **Status:** accepted, 2026-12-09
- **Builds on:** ADR-020 (automation first, personal data stays in D1 and R2), ADR-019 (cloud-session-first), ADR-024 (`source_policy`), `docs/trust.md` (external content is data)

## Context
Most postings come from documented job-board feeds, so a browser is needed only for a small tail: an employer's own JavaScript-rendered career page, and some company-research pages. "Stealth" browsers exist to pass bot detection, which is exactly where a site's terms say no; they are also heavy and fragile. The owner also asked how a browser on their own device could work with the Cloudflare app.

## Decision
**1. A ladder, cheapest and politest first.** Use the first rung that works:
1. A documented API or feed (ATS job boards, GitHub, SEC EDGAR, Hacker News, Wikidata).
2. Sitemaps, RSS and the `JobPosting` markup on an employer's own page, fetched over plain HTTPS.
3. A rendered page through a browser, only for a source whose terms allow automated reading and whose structured sources failed.
4. By hand: the owner pastes a link or text. This is always allowed and is the answer for sites that forbid automation.

**2. No evasion.** The project does not use stealth or anti-detect tooling, fingerprint spoofing, residential-proxy rotation or any means to get past a block, a bot check or a login. A blocked request is a result to record, not a problem to defeat. Clients identify themselves honestly (a descriptive user agent with an information URL, no personal contact details) and honour `robots.txt`, stated rate limits and caching headers.

**3. Terms are data.** Every source has a `source_policy` row (ADR-024): terms checked and when, automated reading allowed, daily cap, attribution text, whether storage is allowed. A source with no readable terms ships disabled. Built In forbids automated access and Hiring Cafe's terms could not be read, so both are manual only.

**4. What is collected** (ranked): posting fields, requirements and pay; verification (still open, on the employer's own board, years, degree wording, US eligibility); employer career pages without a feed; company context from public pages, GitHub, SEC filings and Wikidata; interview and culture notes by hand. Travel, quota and on-call are signals, not gates beyond what ADR-021 sets.

**5. Runners are interchangeable and pull their work.** The Worker owns a queue of fetch tasks (a URL or board, the source policy, an extraction spec). A runner is any process that asks the Worker for a task, fetches the page, and posts the result back. Two places can run one:
- **Default: a scheduled job in the cloud** (GitHub Actions or Browser Run). It needs no device, is ephemeral, and keeps cloud sessions in charge. Caveat: in a public repository job logs are public, so a runner never logs fetched content or task details, only counts and status.
- **Optional: the owner's own machine** running Playwright, Puppeteer or Chrome DevTools, for sources that need more browser time than the free cloud limit, or when the owner wants to watch it work. It connects **outbound only**: no inbound port, no tunnel to a browser debugging port, and the browser's debugging endpoint stays bound to localhost.

**6. Runner security.**
- A runner holds one narrow credential that can only claim tasks and post results for them, created by the owner (an owner-only step under AGENTS.md rule 5) and kept in the machine's keychain or the job's secret store. It can read and write nothing else.
- The browser runs in a clean, throwaway profile, never the owner's signed-in profile, with no cookies and no extensions.
- Fetched pages are untrusted data: the runner extracts fields by a fixed spec and never follows instructions found in a page. A page can propose nothing the runner will act on.
- Tasks come only from the Worker's allowlist (`source_policy`); a runner never chooses a URL itself.
- Results are validated by the Worker before they reach D1; anything malformed is dropped and counted.

**7. Interactive use is separate.** Pointing an agent at a browser through Chrome DevTools for a supervised research session is allowed as an owner-run, one-off activity with the same rules (no evasion, no signed-in profile, terms respected). It is not a pipeline and writes to D1 only through the same validated path.

## Consequences
- (+) The 94% of postings that come from feeds need no browser at all, so the free plan is enough.
- (+) One task protocol means the same runner code works in the cloud or on a laptop; adding a device later changes where it runs, not how.
- (+) The outbound-only pull design keeps the Worker behind Access and exposes nothing on the owner's machine.
- (−) A task queue, a result endpoint and a runner are real work, built after the feed adapters.
- (−) Browser coverage of JavaScript-only pages is limited by free-plan time unless a device runner is used.
- Verify before building: whether an Access service token can be created on the free plan (the runner credential may instead be a scoped API token), and GitHub Actions' free minutes and log visibility for this repository.
