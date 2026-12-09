# Research: customer-facing roles and public job sources, December 2026

Two read-only research passes. **UNVERIFIED** means a primary page could not confirm it. Salary and role-detail sources are mostly vendor blogs, job boards and small samples: use them for direction, not for decisions. Decisions are in [ADR-021](../adr/ADR-021-customer-facing-role-family.md); this feeds the scanner and the adapter list in the [import plan](../import-plan-icloud-career.md).

## 1. Customer-facing technical roles (early career, US)

| Family | What it is | Quota | Travel | On-call | Reach at about 1 to 3 years |
|---|---|---|---|---|---|
| Implementation, integration, customer engineer (post-sale) | Technical onboarding and integration | Usually none | Low | Sometimes | Most reachable |
| Technical support engineer, tier 2 or 3 | Cases, escalations, debugging | None | None | Often business-hours rotation | Reachable; risk of being stuck, so plan an exit into customer success or solutions work |
| Solutions or sales engineer (pre-sales) | Demos, proof of concepts, discovery, alongside sales | Often variable pay, commonly about 70/30 base to variable (vendor and self-reported sources) | Some | Rare | Reachable at associate level if demos and POCs can be shown |
| Technical account manager | Post-sale advisory | Sometimes renewal targets | Some | Sometimes | Usually wants more experience |
| Forward deployed engineer | Builds and runs software in the customer's environment | Rarely | Can be high (a quarter up to most of the time in some postings) | Not seen | New-grad and associate tracks exist; high value, ambiguous scope |
| Developer advocate | Content, talks, community | None | Some | None | Hardest: needs public artifacts and writing |

- Titles overlap: solutions engineer and sales engineer are largely interchangeable; customer engineer is usually post-sale.
- US Bureau of Labor Statistics (sales engineers, May 2025): median pay about $124,900, a bachelor's degree, no required experience, some travel. <https://www.bls.gov/ooh/sales/sales-engineers.htm>
- Entry-level sales-engineer total compensation on one aggregator was a small sample (n=14), median about $92k with a wide spread. Treat as low-confidence.
- Hiring advice for developer advocates warns against thin engineering experience and weak writing, and uses take-home exercises judged on thinking. <https://www.amplifypartners.com/blog-posts/how-do-i-hire-a-developer-advocate-4da3b>
- **UNVERIFIED:** early-career pay for implementation, support and FDE roles; equity norms; how common unpaid proof-of-concept work is; on-call norms for solutions and FDE roles.

### Draft scanner signals (case-insensitive text patterns; all produce a stored phrase, never a verdict)
- Demo and POC: demo, product demonstration, proof of concept, POC, pilot, trial.
- Discovery: discovery call, technical discovery, scoping, qualify.
- Travel: `NN% travel`, travel up to, away from home (flag above 25%).
- Quota and pay: quota, OTE, on-target earnings, commission, variable, accelerator, renewal targets, bookings. Positive: "no quota", "not quota-bearing".
- On-call: on-call, rotation, pager, 24x7, follow the sun, after-hours, weekend. Positive: "no on-call".
- Customer-facing: customer-facing, client-facing, embedded, on-site, executive.
- Support tier: tier 2, tier 3, escalation, case queue, SLA.
- Years: `N+ years` (flag 3 or more as reach risk).
- Warning phrases: wear many hats, scrappy, and other duties as assigned; a take-home asking for a prototype or real customer data.
- Evidence signals: blog, talks, conference, open source, technical writing, documentation; plus engineering-depth terms and AI wording (LLM, agents, RAG, evals).

## 2. Public job sources (for a free-plan Worker)

| Source | Endpoint shape | Notes |
|---|---|---|
| Greenhouse | `boards-api.greenhouse.io/v1/boards/{token}/jobs` (`?content=true` for descriptions) | Documented, no auth for reads, stable. No remote flag, compensation or posted date in the list. Rate limit text gives no numbers. Best first adapter. |
| Ashby | `api.ashbyhq.com/posting-api/job-board/{name}` (`includeCompensation=true`) | Documented, clean JSON with HTML description, remote flag and optional compensation. No pagination or rate limit documented. |
| Lever | `api.lever.co/v0/postings/{site}?mode=json` (EU host exists) | Documented; `skip` and `limit` paging; plain-text description; optional salary range. The 429 limit applies to apply posts only. |
| Remotive | `remotive.com/api/remote-jobs` | Feed delayed 24 hours. Documented limit: a few fetches per day, at most 4, and blocked above 2 a minute. Must link back and name the source; must not be republished to third-party job sites. |
| RemoteOK | `remoteok.com/api` | Must link back with a followed link and name the source. No rate limit found. |
| Arbeitnow | `arbeitnow.com/api/job-board-api` | Skip: the owner's source decision already excludes it (mostly EU postings, noise for a US search). |
| SmartRecruiters, Workable, HN hiring threads, other feeds | not verified | Workable's widget endpoint is undocumented and fragile. Verify before use. |

- **Schema.org JobPosting JSON-LD** is the fallback for career pages, but Google's guidance says the markup belongs on single-posting pages only, so do not rely on it for list pages. <https://developers.google.com/search/docs/appearance/structured-data/job-posting>
- **Finding a board without search engines:** known URL shapes (`boards.greenhouse.io/{token}`, `jobs.lever.co/{site}`, `jobs.ashbyhq.com/{name}`) from a company's own careers link, validated with one request. Keep the list hand-curated in D1; do not crawl.
- **Politeness:** use a generic, contact-free user agent with an info URL; honour stated per-source caps (Remotive's is the binding one); use ETags where offered, otherwise a content hash; store only what is needed; show attribution. robots.txt is not access control but should be honoured for pages parsed. No LinkedIn scraping. Not legal advice.
- **Design for 10 ms CPU:** one queue message per board; fetch the list first, hash each job's id and updated time, fetch or parse a description only for new hashes; store the last ETag or hash per board and skip unchanged boards; defer HTML cleanup to a later step. Queue limits on the free plan: 10,000 operations a day, batches of 100.
- **UNVERIFIED:** Ashby pagination and limits, Greenhouse and Lever GET rate limits, SmartRecruiters public access, Workable widget behaviour, HN search endpoints, the We Work Remotely terms (page blocked), and several smaller feeds.

## 3. Second pass: wider ATS feeds, the owner's chosen sources, and board discovery

**Wider ATS feeds** (status as checked; undocumented endpoints must fail closed and never be a core dependency):

| Provider | Endpoint shape | Status |
|---|---|---|
| Greenhouse, Ashby | as above; no ETag or Last-Modified documented for either, no published rate numbers | Verified, documented, keyless |
| Lever | as above; a one-request-a-second courtesy pace is commonly used | Pace UNVERIFIED on the official page |
| Personio | `{account}.jobs.personio.com/xml`, keyless, no pay field | Verified; the host differs per account |
| Gem | `api.gem.com/job_board/v0/{vanity}/job_posts/`, keyless reads, full list in one call, no salary | Verified at reference level |
| Recruitee | offers API; official docs say a careers-site token is required | Treat as token-required |
| Teamtailor | per-site RSS; token REST API | UNVERIFIED (sources disagree) |
| BambooHR careers list, Breezy `/json`, Workday job-search JSON | undocumented | UNVERIFIED and fragile: best-effort adapters only |
| Comeet | token as a query parameter | UNVERIFIED |
| Rippling, Dover, Paylocity, iCIMS, Jobvite, Pinpoint, Homerun, Join | no usable primary evidence | NOT CHECKED |

**The owner's chosen sources:**
- **Himalayas:** terms read. Show it as the source with a visible link, apply through its link, cache where possible, remove expired jobs, and never pass its data to another job board, aggregator or feed or use it for JobPosting markup. Fine for a private tool.
- **RemoteOK:** link back with a followed link and name it as the source, or API access can be suspended. No rate limit found.
- **Built In: do not use.** Its Community Terms of Use (dated 2025-05-23, section 3(f)) prohibit accessing or copying the site "through the use of bots, spiders, scrapers, web crawlers, indexing agents, or other automated devices or mechanisms", even though its robots.txt allows job pages. No public API or feed was found. A person may still read it by hand and add a posting by its link (a manual entry), and the same posting is usually on the employer's own board, which is the source to scan.
- **Hiring Cafe: unclear, treat as do not use.** Its terms page returned HTTP 403, so no terms text was read. Its robots.txt disallows several internal paths and says a client requesting them "is ignoring this file". It has no documented public API or feed. Use it by hand only, until the terms can be read.
- **Jobicy, The Muse, Adzuna, Working Nomads:** terms not read. Do not use until they are.
- **HN "Who is hiring":** keyless; find the monthly thread at runtime, never hard-code an id.
- **USAJOBS:** free key; stable. Federal roles only.

**Discovering company boards (offline, not in the Worker):** the Common Crawl index can be queried by host pattern to find board hostnames for the common ATS hosts (its terms and rate limits are not checked). A public GitHub list documents about twenty ATS board APIs, but its license is not checked, so use it as reference only. Certificate-transparency and DNS discovery were not checked and would be large batch work.

**Adapter priority, whole list:** 1. Greenhouse and Ashby; 2. Himalayas; 3. RemoteOK; 4. HN hiring threads; 5. USAJOBS; 6. Personio and Gem; 7. Lever; 8. Recruitee and Teamtailor once verified; 9. undocumented feeds as optional, fail-closed adapters.

**Avoid:** LinkedIn, Indeed, Glassdoor, Wellfound and Levels.fyi scraping; any source without a readable terms page; passing Himalayas data onward; Common Crawl inside a Worker; the Google Indexing API for listings.
