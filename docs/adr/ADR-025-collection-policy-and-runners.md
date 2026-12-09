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

**5a. Daily scan, plus a button.** One Cron Trigger a day enqueues one message per due board (ADR-024 `source_policy` decides which are due). A **Scan now** button, for everything or for one company, creates the same tasks at high priority through the same path, so there is a single code path to test. Scanning is not hourly: postings change slowly and the free plan budgets (below) are sized for one scan a day. Because the button only inserts tasks, it works whether the runner is the cloud job, the owner's machine, or the Worker's own queue consumer.

**5b. Where each kind of task runs.**
- **Feeds in the Worker's queue consumer:** the documented job-board APIs, one board per message, within the CPU rules below.
- **The cloud runner:** a scheduled GitHub Actions workflow each day (after the Cron), plus a manual dispatch for the button. This is the **heavy lane**: boards or pages too big for the Worker's 10 ms, and anything that needs a rendered browser. The owner judges the free Actions minutes ample for this repository. The button reaches it through a repository-scoped, fine-grained GitHub token kept as a Worker secret (actions permission only), created by the owner; without it, button tasks wait for the daily run or a device runner.
- **The owner's machine:** optional, as in 5.

**5c. The 10 ms CPU rules.** Active CPU time counts, awaited network and database time does not (Cloudflare's limits page). Queue consumers are Workers and share the per-invocation CPU limit; the documented 30 second default is for the paid plan, so design for 10 ms.
A rough local benchmark (Node as a proxy for Workers, synthetic data of realistic sizes; to be confirmed by a real measurement) gave:

| Work | Cost |
|---|---|
| Parse a board list without descriptions: 100, 500, 1,500 postings | about 0.03, 0.13, 0.4 ms |
| Parse, hash `id` plus `updated_at`, and title prefilter: same sizes | about 0.1, 0.4, 1 ms |
| Parse a board **with** descriptions: 0.9 MB, 4.4 MB, 13 MB | about 0.4, 1.8, 5 ms |
| Twenty signal patterns over one 9 KB posting; over 20 postings | about 0.05 ms; about 1 ms |

The same work was then run inside workerd, the Workers runtime, locally on the owner's Mac (same JavaScript engine, a different CPU, no network): parse, hash and prefilter a list of 100, 500 and 1,500 postings took about 0.13, 0.64 and 1.9 ms; twenty patterns over twenty postings about 1.0 ms; parsing 500 postings with full descriptions about 2.1 ms. It agrees with the Node numbers, which supports the margin below, but it is still not the production CPU measurement (5), and it excludes request handling and the D1 call, so the rules leave a wide margin:
1. **Never fetch descriptions in the list call.** Fetch the list, hash each posting, and fetch the detail of only the new or changed ones.
2. **Small batches:** at most about 20 postings through signal extraction in one invocation, and at most about 40 detail fetches (the 50 subrequest limit is the other bound).
3. **Split, never stretch.** A board with more new postings than a batch is split across messages; the queue's retry carries the rest.
4. **A heavy lane, not a bigger Worker.** A task that fails with a CPU-limit error is retried once with half the batch, and then marked `needs_heavy_lane` and sent to the cloud runner, which has no 10 ms limit.
5. **Measure after the first real scan** using the Workers metrics, and revise the batch sizes. The benchmark is a floor for confidence, not a result.

**5d. The usage panel.** A page in the app shows today's use against each limit with a bar and the remaining headroom: Worker requests, D1 rows read and written, queue operations, Cron runs, browser minutes, cloud runner minutes, and model tokens and cost. The Worker keeps its own counters in a `usage_daily` table (ADR-024) and may read Cloudflare's analytics for the rest. At 80% of any cap discovery stops and the app stays read-only for that resource; at the model budget (ADR-020) model calls stop. The panel also lists tasks that were retried, blocked, or sent to the heavy lane, so the cause of any cost is visible.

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
- Verify before building: whether an Access service token can be created on the free plan (the runner credential may instead be a scoped API token), the real CPU time of a board scan on Workers (5c), and what Cloudflare's analytics expose for the usage panel.
- Runner implementations: the claim and result messages are a language-neutral schema. The first runner is TypeScript (it shares the adapters and extraction code with the Worker, and Playwright is first-class there). A Rust runner may follow as an optional second implementation, proven by the same conformance suite (lease handling, schema validation, honouring blocks, never choosing its own URLs). Rust has the memory-safety argument for parsing untrusted pages; C++ has no mature browser-driving ecosystem and none of that argument, so it is not planned.
- Verified 2026-12-09: the repository is public, so standard GitHub-hosted runners are free and recent CI runs take about 40 seconds; public means job logs are public. Scheduled workflows in a public repository are disabled after 60 days without repository activity, so the daily workflow needs a keep-alive or a check in the usage panel.
- Settled by the owner: Actions free minutes are ample for this repository, so the cloud runner is the default heavy lane. Public-repository logs stay public, so runners log only counts and status.
