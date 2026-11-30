# EVO-18: AI-led discovery

**Status:** In Progress. Approved (owner, 2026-11-30). The [13 decisions](#owner-decisions-2026-11-30) are all as proposed except 10: the local model may read job-alert mail. Code lands one PR at a time, each reviewed by the owner. [Later decisions](#later-decisions-2026-11-30) change parts of it.
**Linear:** JOB-25 (roadmap id `EVO-18`, Track C). Direction: `project/evolution.md` as revised in PR #70.
**Builds on:** [ADR-006](../../../docs/adr/ADR-006-in-process-scanner.md) (scanner and guarded client), [ADR-007](../../../docs/adr/ADR-007-local-only-ai.md) (local AI, no tools), [trust.md](../../../docs/trust.md).

## Problem

The app finds jobs only on boards the owner added by hand. Discovery should find new postings and new boards every night. The local model plans searches and reads pages. Code does every fetch. The model has no tools and never browses.

## What research changed in the approved direction

Read these first. Details are in [Source checks](#source-checks-2026-11-30).

| # | Finding | Outcome |
|---|---|---|
| F1 | **Telegram prohibits this.** Its ToS forbids scraping by any user or third party. Its content-licensing terms forbid harvesting platform data and using it to deploy AI. A local model counts. | **Dropped** (decision 1). |
| F2 | **Common Crawl has no US Lever boards.** `jobs.lever.co` blocks CCBot. I found no board capture in the latest crawl. | Index probing covers Greenhouse, Ashby, EU Lever and Paylocity. US Lever boards come only from other sources. |
| F3 | **"Obey robots.txt" conflicts with some APIs.** The Common Crawl index, Adzuna and Remotive disallow API paths that their own docs invite clients to use. | robots.txt governs page fetches. A documented API follows its terms and limits (decision 3). |
| F4 | **Lightpanda would bypass the guarded client.** It resolves names and loads subresources itself. | Put it, and SearXNG, on networks whose only way out is our own gateway. |
| F5 | **Comeet has no third-party API.** Its Careers API needs a token that the company copies from its own settings. | No Comeet provider yet, and never a token taken from a page (decision 9). |
| F6 | **Adzuna and Himalayas add duties.** Adzuna: attribution, all queries "via Adzuna", no contact with third parties. Himalayas: attribution, and Apply must use its link. | Their rows never seed ATS probing, and their apply links are never swapped for ATS links. |
| F7 | **Live scans can't take new text safely yet.** ADR-006 says nothing saves Rust-fetched text before EVO-8's posting guard. | The early PRs save only validated board names and counts. Text waits for the guard. |
| F8 | **This narrows the roadmap's planner.** The roadmap has the model plan queries, ATS domains and companies. A free-text company or board name from a model would be a guess, and a way for data to leave. | The model plans queries and picks ATS sites from a fixed list. **Companies come only from ATS URLs found in hits**, never from the model. |

## Goals

- A nightly run, per user who turns it on, that finds candidate postings and boards from the approved sources.
- **AI is central:** the model proposes searches, sorts hits, and reads pages and job-alert mail. Code builds, fetches, checks, dedupes and filters.
- **The owner approves** every new job, board and query before it changes anything.
- Everything fetched is untrusted data. Nothing leaves the machine except HTTP requests that code builds from approved values.
- Discovery never delays interactive AI by more than one model call.

## Non-Goals

- EVO-8 (posting guard, Tier 0, switch-over), EVO-10c (bench, routing table) and EVO-11 (rubric). This change uses them.
- EVO-19's learning loop. This change adds only the smallest approval queue, which EVO-19 extends.
- Auto-apply, outreach, logins, cookies, CAPTCHA solving, proxy rotation.
- New ATS providers. One is added when an approved board needs it.
- Telegram (F1, dropped by decision 1).

**Rejected:**

| Option | Why not |
|---|---|
| Browser Use and other autonomous browser agents | They give the model tools. One injected page could then act. This breaks ADR-007. |
| LinkedIn MCP | It needs a login or cookies, and puts the owner's account at risk. |
| JobSpy on LinkedIn or Indeed | It scrapes sites that restrict automated access (their terms were not re-read here). We read only the owner's own alert emails. |
| Cloud readers (reader proxies, hosted scraping or extraction APIs) | They send queries, URLs and page text to a third party, and break local-only. |

## Source checks (2026-11-30)

Checked from this host with a generic client name. "Live" means one or a few real requests.

| Source | Terms and limits (primary docs) | Shape and live result | Verdict |
|---|---|---|---|
| **SearXNG** | AGPL-3.0. JSON must be enabled in `search.formats`, else 403. The limiter needs Valkey. `outgoing.proxies` is supported. Official arm64 image, about 100 MB compressed. | `GET /search?q=…&format=json`. Not run here. | Build, self-hosted. **Upstream engines have their own terms** (decision 7). |
| **Common Crawl index** | FAQ: the CDX API is "heavily rate limited"; on 503 slow down; a blocked IP waits 24 h. Docs say the index is free to query or download. Index host `robots.txt` disallows crawlers. The ToS has an indemnity covering AI use of crawled content; we read URLs only. | `GET /{crawl}-index?url=<host>/*&output=json&page=N`, one JSON object per line. Works; see below. Several 502 and 504. | Build: once per new crawl, one request at a time. |
| **Greenhouse, Ashby, Lever** | Public posting APIs, no key. `api.lever.co` `robots.txt` sets `Crawl-delay: 1`. No numeric read limit found. | Already read by EVO-7. | Reuse. At most 1 request a second per host. |
| **Comeet** | See F5. The Careers API applies IP throttling. The Job Board API is for partners. | Hosted pages under `www.comeet.com/jobs/` are in Common Crawl. `robots.txt` shows no rule for `/jobs`. | Defer. |
| **Adzuna** | Personal job search is permitted. Free key; the free tier "is intended for evaluating the API". Limits show in the account. Published ads need an "Adzuna" label of at least 116×23 px, linked. "Direct all queries via Adzuna"; contacting a third party is a breach. On termination, delete its data. API host `robots.txt`: disallow all. | `/v1/api/jobs/{country}/search/{page}` with `app_id`, `app_key`, `what`, `where`. Description is a snippet; `redirect_url` goes through Adzuna. Without a key: 400. | Build, off by default (decision 4). |
| **Arbeitnow** | No key. "Please do not abuse", link back. Site terms: API "as is", access can be revoked. | `/api/job-board-api?page=N`: 200, 300 rows with `description`, `remote`, `url`. Header `x-ratelimit-limit: 50`. Hourly updates. No keyword search documented. Coverage is regional. | Build: a few pages a night, filtered locally. |
| **Himalayas** | No key needed; keyless callers share one allowance. Free key: 60 a minute, 10,000 a day. Cached 1–2 h. Credit and link back. Apply must use `applicationLink`; don't pass rows on. Job pages are closed to automation. | `/jobs/api?cursor=` and `/jobs/api/search?q=&country=&page=`, 20 a page: both 200. | Build, API only. |
| **Remotive** | At most about 4 calls a day; more than 2 a minute is blocked. Link back and name Remotive. Listings are 24 h late. `robots.txt` disallows `/api/*`. | `/api/remote-jobs`: 200. With no parameters, and with `limit=2`, it returned the same 16 jobs and `total-job-count: 16`. So the public feed listed **16 jobs in all**, and `limit` looked ignored. | Build last, 1 call a day, off by default (decision 5). |
| **Job-alert emails** | The owner's own mail, `gmail.readonly` (already granted; a restricted scope). Google's [Workspace user data policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy) applies; see [Alert mail](#alert-mail). | Today's sync reads metadata only. No mailbox was read for this proposal. | Build: the local model reads (decision 10). Links are never fetched. |
| **HN "Who is Hiring"** | Official Firebase API: "currently no rate limit"; `robots.txt` allows `*.json`. Y Combinator's site terms forbid scraping the website. | `/v0/user/whoishiring.json`, then `/v0/item/{id}.json`. User endpoint: 200. Recent monthly threads had about 380 comments. | Build on the official API only. |
| **Bluesky search** | `robots.txt` allows crawling the public API, a handful of concurrent requests, 429 to back off. | `app.bsky.feed.searchPosts`, no auth: `api.bsky.app` **200**, `public.api.bsky.app` **403**. Third parties report 403 on both from some networks. | Build as best effort. On 401 or 403 the source turns off. **Never add a password** (decision 8). |
| **Mastodon tag timelines** | Public unless the instance turns off public preview (then 401). 300 calls per 5 minutes per IP. Terms vary by instance. The one probed instance says in `robots.txt` that its content may not be used for LLM training; we don't train. | `/api/v1/timelines/tag/{tag}`: 200, `x-ratelimit-limit: 300`. | Build. The owner names the instances and checks their terms. 401 turns one off. |
| **Telegram previews** | See F1. No `robots.txt` (404). The licensing exception covers only Telegram clients, bots and mini apps; AI use needs consent from every user concerned. | One shape check, made before I read the terms: server-rendered posts. | **Dropped.** |
| **Lightpanda** | AGPL-3.0-only. Release 1.0.6 (2026-11-27), arm64 image about 59 MB compressed. | Flags read in source and help text, not run: `--obey-robots`, `--block-private-networks`, `--block-cidrs`, `--http-proxy`, `--http-max-response-size` (default **1 GiB**), `--v8-max-heap-mb`. It refuses a Mozilla user agent. **Telemetry is on by default.** | Build, isolated. |

### Does the Common Crawl approach work?

Yes, with the Lever gap. Crawl `CC-MAIN-2026-47` (captured 2026-11-06 to 11-19). Counts only. "Segments" are distinct first path segments in the pages read. They include dead boards and other paths, so they are **candidates**, not boards.

| URL prefix | Index pages | Read | Rows | Distinct segments |
|---|---|---|---|---|
| `job-boards.greenhouse.io/` | 22 | page 0 | 2,071 | 145 |
| `boards.greenhouse.io/` (old host, redirects) | 6 | page 0 | 1,168 | 94 |
| `job-boards.eu.greenhouse.io/` | 3 | all | 1,796 | 108 |
| `jobs.ashbyhq.com/` | 3 | pages 0, 1 | 1,313 and 2,237 | 304 and 576 (not deduped) |
| `jobs.eu.lever.co/` | 1 | all | 1,057 | 63 |
| `recruiting.paylocity.com/recruiting/jobs/All/` | 2 | page 0 | 2,480 | 2,167 board ids |
| `www.comeet.com/jobs/` | not reported (504) | first 100 rows | 100 | 47 companies |
| `jobs.lever.co/` | not reported (504) | page 0, 3 narrower queries | 29, all `robots.txt` | **0** |

### Not verified

- Terms of the individual search engines SearXNG would query, and how often they block a home IP.
- Adzuna's numeric limits (account only), and whether nightly personal use fits "evaluating".
- Arbeitnow's rate-limit window.
- Bluesky's official policy for unauthenticated search (its docs moved and did not render).
- For LinkedIn, Indeed and Wellfound alert mail (no mailbox was read): the layouts, sender addresses, link hosts, and where a link carries the job id.
- Whether the Gmail API returns Google's `Authentication-Results` header on these messages, and its exact form. It should arrive with the other headers; this was not tested.
- How Google's policy applies to a personal app in Testing mode: whether it would accept our controls as "other prompt injection protection", and whether its restricted-scope security assessment applies. The scope itself is not new.
- The full Greenhouse, Ashby and Paylocity candidate counts (only some index pages were read).
- Whether Comeet hosted pages carry `JobPosting` ld+json.
- Lightpanda at run time: memory on real pages (the vendor reports 123 MB peak over 100 pages), whether all its traffic honours the proxy, and CDP stability.
- Whether an `internal: true` compose network under OrbStack blocks `host.docker.internal`. The tests must prove it.
- SearXNG's memory use.

## Design

New module `crates/api/src/discovery/`. It reuses the EVO-7 scanner, `canonicalize_url_key`, `board_link`, the posting-reference parser in `scanner/detail.rs`, the AI harness and the scheduler's per-user loop.

```text
targets file ─► seed queries (code) ─┐
triage outcomes ─► plan (model) ─► owner approves ─┤
                                                   ▼
find (code): SearXNG · ATS index + probe · APIs · HN · Bluesky · Mastodon
   ▼ dedupe ─► posting guard ─► target filter (code)
   ├─ structured row ───────────────────────────────► job suggestion
   ├─ known ATS URL ─► EVO-7 scanner ───────────────► board or job suggestion
   ├─ free text (post, comment, snippet) ─► classify (model) ─► keep or drop
   └─ unknown page ─► guarded GET ─► ld+json, else Lightpanda ─► read page (model) ─► suggestion

alert mail ─► sender check, scrub, guard (code) ─► read (model) ─► dedupe, filter ─► job suggestion
              (nothing in or from a mail is ever fetched)
                                                   ▼
                              owner approves ─► `jobs` or `sources`
```

### Configuration: the targets file

Nothing about the search is in code. A `discovery:` block in the per-user targets file (`targeting.yml` today, whatever EVO-11 names it later) holds it. Roles come from the existing `roles`, and exclusions from `scanner_filters`. This does not wait for EVO-11. A test must show that saving rules in the app keeps the block (ADR-004: app rules replace the whole file).

```yaml
discovery:
  enabled: false
  search_locations:            # sent to search engines and aggregators
    - { label: "Springfield", country: "xx" }
  include_remote: true
  redact: []                   # extra text to cut from alert mail before the model reads it
  sources:                     # each is off until set
    searxng: false
    ats_index: false
    adzuna: false
    arbeitnow: false
    himalayas: false
    remotive: false
    job_alert_email: false
    hn: false
    # bluesky and mastodon get a setting only if they are built (later decision D)
  filter:                      # owner direction, 2026-11-30
    role_families: []          # matched on titles; empty means the target roles
    excluded_levels: [senior, staff, principal, lead, manager, director]
    max_level: 2               # keeps I and II; drops III and above
    years_tolerance: 1         # stated years allowed above the candidate's
```

Keys (`ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `SEARXNG_SECRET`) live in `.env`. `DISCOVERY_ENABLED` (default `false`) is the kill switch.

### Routing

| Hit | Where it goes |
|---|---|
| URL on a known ATS board that is already a saved source | Dropped. The source's own scan covers it. |
| URL on a known ATS board that is new | The board name is rebuilt by `board_link`. The EVO-7 scanner reads it. With matching postings, it becomes a **board suggestion**. |
| Anything else that passes the filter | A **job suggestion**. |
| Adzuna or Himalayas row | A job suggestion only. It never seeds a board (F6). |
| A job read from alert mail | A job suggestion only. Nothing is fetched for it, not even a board. |

Jobs from alert mail arrive **without a description** (title, company, location and link only). They are marked that way, and scoring treats them as it does any job without one, until the owner pastes the posting text.

An approved board becomes a row in `sources`. An approved job goes through `ingest_scanned_jobs` as `discovery` (`gmail_alert` for mail). Both are marked as discovered, with the source's name and, where required, its credit and its apply link.

**ATS probing** is code only. It collects board names from the index, then reads up to 500 boards a night, oldest check first, through the EVO-7 parsers (Greenhouse without descriptions). It matches titles and locations against the targets file. It saves the board name, provider, counts and the check time, and no posting text. The company name is made from the board name, and the owner can edit it.

### Alert mail

The owner decided (10) that the local model may read job-alert mail. Today `trust.md` says synced mail never reaches a model. **The PR that adds alert parsing (PR 7) amends it**; nothing changes before that.

**What code does, before and after the model:**

1. **Fetch.** A separate Gmail query for the alert senders, since the cursor. Only for those messages: Gmail's size estimate first, then `format=raw` for the ones under the cap. The cap is checked again on the bytes, and a message that declares an attachment is skipped, before anything parses it. Today's inbox sync is untouched: it stays metadata-only, and nothing from it reaches a model.
2. **Verify the sender.** All of these, or the message is skipped and counted:
   - exactly one `From` header with one address, which is on the allowlist. The list holds the **exact alert addresses** of the three services, each with its expected domain. A domain alone is too wide: the same domains send other mail, which can carry other people's messages. The list is constants in code, so no setting can widen it. These automated service addresses aren't personal data, and they are the **one exception** to the rule that no real email address goes in git;
   - **Gmail's own authentication result:** the topmost `Authentication-Results` header written by Google's receiving server (expected id `mx.google.com`). Every other such header, ARC included, is ignored, because a sender can add them;
   - in it, `dmarc=pass` for the From domain. If it reports no DMARC result, a `dkim=pass` signed for that domain. A DMARC fail is always refused.

   **If Gmail exposes no result for a message, it isn't read.** If the host check shows that this is true of a whole sender, PR 7 stops and asks. It doesn't fall back to the From line alone.
3. **Reduce the input.** Only the body, turned into text. **No headers, subject or recipient fields.** Code then removes:
   - the connected account's address, every address in the message's recipient headers, and then any other email-shaped text;
   - the recipient's display name from those headers, the user's display name in the app, and every `discovery.redact` entry (name variants, a street address, a phone number), as whole words, ignoring case;
   - footer blocks ("this email was sent to…", unsubscribe, settings);
   - every URL. Alert links can carry personal tracking or sign-in tokens.

   This is best effort. An unusual form of a name can get through. The model is local, so it stays on the machine.
4. **Link list.** Code takes only `https` links on that sender's allowed link hosts, without unsubscribe or settings links. The model sees a number and the link's reduced visible text, **never the URL**. EVO-8's guard runs on the body and the link text.
5. **Read.** `discovery-read`, with the same schema and verbatim-quote checks as a posting. **No tools.** A quote must appear in the same reduced, guarded text the model saw. Each quote is at most 200 characters. A job without a quoted title and company is dropped, and so is a value that touches removed text. A link number may serve one job only; if two claim it, neither keeps it.
6. **Output.** Untrusted **job suggestions only**. Mail output never changes an application, a thread link, a follow-up, the calendar or a setting, and never causes a request. `discovery-classify` isn't used on mail.
7. **Keep little.** No body, excerpt or model reply is stored. `discovery-read` is never cached. When a mail read fails, the audit row and the logs get a reason code only: today's error text can repeat part of the model's reply. A suggestion holds title, company, location, their quotes, the sender and a trimmed link: only the part that carries the job id stays, and other query parameters are dropped. The cursor moves past a message once it is finished: read, refused by a sender rule, or still invalid after the retry (counted, so one bad mail can't block the rest). It waits on a message that the model or the cap hasn't reached, so a model outage loses nothing. Text past the third call is cut and counted.

**Model or code?** In PR 7 **the model reads all three senders. No sender gets a code parser**: no layout has been seen, so none can be called stable. Code always does the sender check, text reduction, link list, job id and dedupe. A code **fast path** may be added for one sender later, in its own PR, once four weeks of runs show that its layout holds and its mail takes a real share of the read budget. It must hand a message back to the model whenever its layout check fails.

**Nobody else reads real mail.** Layout facts come from a host command, `--alert-mail-check`, that looks only at mail from the three services' own domains and prints structure only: for each `From` address, counts of messages, authentication results, job-id matches and text sizes, plus link host names and query parameter names. **The `From` address is the only address it prints**, and only one seen on at least 3 messages; rarer ones are counted together, so a one-off address that carries a token isn't shown. It prints no recipient, display name, subject, body or link value. The owner confirms which printed addresses are the alert streams. The implementer, which may be a cloud coding agent, runs it and sees only that output. Real mail is never saved to a file, the bench included. **The invented fixtures are the only examples in git.**

**Google's policy** (read 2026-11-30). For restricted scopes it also asks for prompt-injection protection, "Model Armor or other". Its Limited Use rules, and how the design meets them:

| Rule | Here |
|---|---|
| Use mail data only for visible, user-facing features | Job suggestions in the app. Each user opts in with `job_alert_email` in their own targets file. |
| No transfer, apart from listed exceptions | The model is local. No mail text goes to a search, a fetch or a cloud service. An approved job is then an ordinary job. |
| No training of models beyond a personalized one | Nothing is trained. |
| People don't read the data without the user's consent | Only the user sees suggestions. See "Nobody else reads real mail". |
| Prompt-injection protection | No tools, a forced schema, quote checks, the posting guard, no fetches, and approval. |
| The app or its website states that it follows Limited Use | PR 7 adds the statement to `README.md` and beside the Google connection in Settings. |

### Model tasks

Three new routed tasks, each with a prompt, a schema (`reasoning` first), Rust checks, an audit row and bench cases. All run as `Wait::Batch`.

| Task | Input | Output, as checked by Rust |
|---|---|---|
| `discovery-classify` | One guarded post, comment or search snippet (≤ 1,500 characters) | `kind`: job, job list, board or noise. A job needs a verbatim quote that shows it is hiring. Anything else is dropped from the night's list. |
| `discovery-read` | One page's guarded text, or one alert mail's reduced and guarded body (both under the 6,000-character posting cap; a longer mail is split into at most 3 calls), and a numbered link list that **code** extracted | Up to 20 jobs: title, company, location, each with a verbatim quote, and an apply link **as a list number** (`L3`). The model never writes a URL. A value whose quote isn't in the input is dropped. |
| `discovery-plan` | Target roles, search locations, the approved queries and their yield, and titles and companies of recently saved and skipped jobs, **never ones that came from alert mail**. **No** pay, profile, name or home address. | Up to 5 new queries: a source, a role from the targets (by number), a location (by number), an ATS site from a fixed list, and up to 3 extra words (letters, digits, `+#.-`; ≤ 24 characters each). Each has a reason. **Every one waits for approval.** |

**Seed queries** need no model and no approval: roles × search locations × the fixed ATS site list, all from the owner's own file.

**Routing and bench.** EVO-10c adds the task-to-model table (not in PR #69 yet). The three tasks join `AiTask`, that table (default model) and `BENCH_TASKS`. Synthetic cases go in `bench/golden-synthetic/`, including injected pages and invented alert mail with `forbidden_text`. Metrics: valid rate and latency for all three; precision and recall of `job` for classify; field accuracy and quote rate for read; allowed-shape rate for plan. Calls are grouped by model to limit swaps.

**Proposed companies** are board suggestions built from a known ATS URL in a hit. The model does not invent companies or board names.

### Data model (per-user database, ADR-005)

One additive migration. `sync_runs` isn't used: its `CHECK` has no discovery type. `jobs.source_type` and `filtered_audit` already allow `discovery` and `gmail_alert`.

| Table | Holds |
|---|---|
| `discovery_source_state` | One row per source (and per Mastodon tag): cursor, last success, last error, back-off until, turned-off reason. Sources themselves are fixed in code and enabled in the targets file. |
| `discovery_runs` | Start, end, status, stop reason, and per-source counts: requests, rows, new, duplicate, filtered, model calls and seconds, suggestions. |
| `discovery_queries` | Source, query parts, origin (`seed` or `model`), reason, status (`pending`, `approved`, `rejected`), times, last yield. |
| `discovery_boards` | Provider, board name (unique together), origin, last checked, posting and match counts, status. |
| `discovery_hits` | Run, source, URL, `url_key` (unique), posting reference, guarded title, company and location, guarded excerpt (≤ 1,500 characters), guard flags, content hash, class and who classed it, first and last seen. For alert mail, no excerpt. |
| `discovery_suggestions` | Kind (`job`, `board`, `query`), `dedupe_key` (unique), hit, payload, quotes, reason, possible-duplicate job, status (`pending`, `approved`, `rejected`, `expired`), times, resulting job or source id. |
| `jobs.discovered_via` | New nullable column: the discovery source, for the badge, the credit and a later delete. |

Hits expire after 90 days unless a pending suggestion needs them. Rejected suggestions keep their key, so they never return.

**Dedupe, in order:**

1. **ATS posting reference** `provider:board:ats_id`, parsed from the hit's URL or apply link, against the same parse of saved job URLs. It reuses EVO-8's stored key if that has landed.
   - **Alert mail** has its own reference, `<sender>:<job id>`, parsed from the link's path or query without fetching it. Alert links carry tracking parameters that `canonicalize_url_key` keeps, so the same job in two emails would otherwise get two keys. The reference replaces the URL in the hit's and suggestion's keys. If a layout's link has no job id, the key is the sender plus the normalized company, title and location, compared only among that sender's hits.
2. **`canonicalize_url_key(url)`** against `jobs.canonical_key`, saved hits and suggestion keys.
3. **Company, title and location**, normalized, only marks a *possible duplicate* for the owner. It never drops anything. Aggregator URLs often match nothing else.

Suggestion keys: `job:<reference or url_key>`, `board:<provider>:<name>`, `query:<source>:<normalized text>`.

### Minimal approval queue (until EVO-19)

- `GET /api/discovery` (suggestions, last run, source states) and `POST /api/discovery/suggestions/{id}/approve` or `/reject`. Writes need `X-CareerOS-Client`, as always.
- A **Discovered** section on Sources: plain text only, the link's host shown, links only through `safeHttpUrl`, quotes and guard flags visible, and a query shown exactly as it would be sent. One item at a time or a selected batch.
- Per night at most 30 new job, 10 board and 5 query suggestions. The rest wait. Pending items expire after 30 days.

EVO-19 adds filter and weight proposals to the same tables.

### Fetching rules

- **Guarded client** for every public fetch: https, public addresses only, size caps, timeout.
- **Redirects:** ADR-006 allows none and adds hops "when a real page needs them". Discovery pages will. Up to 3 hops, each checked again for address and robots.
- **robots.txt** (RFC 9309) for every page fetch: cached for the run; a 4xx file allows; a 5xx or unreachable file disallows. A 429, too many redirects, an unreachable host or a file over 500 KiB disallows too. The `robotxt` crate, pinned, parses the file (owner, 2026-11-30: libraries over hand-written code).
- **Per host:** one request at a time. Pages at least 5 s apart, documented APIs at their stated limit and at least 1 s apart, `Crawl-delay` honoured. A nightly cap per host. 429 or 503 backs the source off until the next run; Common Crawl for 24 h.
- **User agent:** an honest `career-os-discovery/<version>`, with no personal contact. EVO-7's board scans keep theirs.
- **Content-Signal:** some `robots.txt` files carry this line (`jobs.lever.co` does: `search=yes, ai-train=no, use=reference`, stated as a reservation of rights). It is parsed with the rules. Where the group that applies says `ai-input=no`, code may still parse an allowed page, but **its text never reaches the model**. We never train on anything.
- **No logins, cookies or stored sessions.** The only credentials are API keys for APIs that issue them (Adzuna, optionally Himalayas).
- **Never fetched:** LinkedIn, Indeed, Wellfound, Telegram and Remotive pages, and Himalayas job pages. Remotive's documented API is the exception (its terms, plan.md). A deny list in code covers search results too.

SearXNG sits at a private address, so the guarded client refuses it, correctly. A second small client talks only to the gateway's two fixed addresses from config, like today's sidecar client. No URL from data ever reaches it.

### Network isolation

```text
app ──[gate network]── discovery-gateway ──[search network, internal]── searxng
                              └──────────[render network, internal]── lightpanda
```

- `searxng` and `lightpanda` are only on **internal** networks: no route to the internet, the host, or the other services. The app is on neither, so neither can call `app:8080` with a forged login header.
- `discovery-gateway` is this repo's binary in the app image (`--discovery-gateway`), with **no volumes and no `.env`**. It is (1) the only forward proxy out: ports 80 and 443, resolving each name itself and dialling only the checked public address (`is_public`, which covers loopback, private, link-local, CGNAT and so the tailnet); and (2) a relay that lets the app reach SearXNG and the CDP port. The relay listens only on the gate-network address.
- Lightpanda also runs with `--obey-robots`, `--block-private-networks` (with only the gateway's address exempt), a response cap, a heap cap, an honest agent suffix and `LIGHTPANDA_DISABLE_TELEMETRY=true`. It runs one page at a time, with a fresh context per page.
- All three: read-only root, no capabilities, `no-new-privileges`, memory limits, images pinned by digest and in the Trivy gate. No host ports.

The app drives Lightpanda over CDP. That needs a WebSocket crate (`tokio-tungstenite`; neither it nor `tungstenite` is in `Cargo.lock`) and a few CDP calls, shared with EVO-17.

## Threat model: prompt injection and hostile content

Assume every page, post, snippet, API row and email is written by an attacker who knows this design.

| # | Threat | Mitigation | What remains |
|---|---|---|---|
| T1 | Page script in Lightpanda calls Ollama, the app, Garage, the scanner or the tailnet | Internal networks, one gateway that dials public addresses only, Lightpanda's own block. Tests prove each target is unreachable. | A gateway bug. It is small and tested against the EVO-7 address list. |
| T2 | The browser or SearXNG is exploited (a young browser running hostile JavaScript) | No secrets, volumes or login there; read-only, no capabilities, memory caps; digest pins | It could lie about page text, or use the gateway to reach public hosts. |
| T3 | Text tells the model to do something | No tools; forced schema; Rust checks; one retry; posting delimiters, with delimiter names neutralized | It can mislabel a hit or make a bad job look good. |
| T4 | The model invents or plants a URL | It picks a number from a list that code extracted. Code applies the URL rules, and rebuilds board URLs from validated names. | The page itself can offer a bad link. |
| T5 | Invented facts | Verbatim quotes, as in `jd-extract` | A page can state falsehoods, and a true quote can mislead. |
| T6 | **Data leaves through search queries** | Seed queries come from the owner's file. Model queries have a fixed shape, wait for approval and are shown as sent. The planner gets no pay or profile data. No model output reaches any other request. | Approved words go out. **Search engines and aggregators see the roles and locations searched, from the home IP.** |
| T7 | Hidden or look-alike text | EVO-8's guard before storage and before any model call; flags shown on the suggestion | Visible persuasion passes. |
| T8 | Fake jobs and phishing links | The owner approves each; host shown; plain text; "discovered" badge; nothing opens or fetches by itself | The owner can still be fooled. |
| T9 | Spoofed job-alert mail, or a forged authentication header | Exact sender address and domain; only the topmost result from Google's server counts; no result means not read | A compromised real sender. A wrong assumption about Gmail's header, which the host check tests. |
| T10 | Resource exhaustion: huge pages, endless lists, link traps | Size caps, at most 3 redirects, one level of links (below), nightly caps per source, host, render and model call, a hard deadline, hit expiry | A noisy night wastes the budget. Run counts show it. |
| T11 | Poisoned text later reaches scoring or tailoring | The same delimiters and guard as any posting; the grounding check on tailoring is unchanged | As today for any posting. |
| T12 | One user's data reaches another | Per-user database, cache and audit; users run one after another | The gateway and SearXNG are shared and keep no history. |
| T13 | **Injected text inside a real alert** (employers write the titles and snippets) | No tools; the same schema and quote checks as postings; the guard; links chosen by number from the sender's own hosts; nothing fetched; suggestions only, each approved | A false job, or a job paired with the wrong one of the mail's own links. The owner sees both before approving. |
| T14 | **Private content reaches the model or is kept:** other mail from the same services, the owner's name and addresses, tokens in links | Exact alert addresses; body only; the removals above; no URL in the prompt; no stored body, excerpt or cache; trimmed links | Name forms the removals miss. It stays on the machine. A trimmed link may stop working; PR 7 checks. |

**Link following** is exactly this. Code may fetch, once, the URL of a search result or one link that code took from a post or comment. A page fetched that way leads to **no** further fetch, except an ATS board rebuilt on a fixed host from a validated name. An apply link is saved for the owner, not fetched. That board rebuild is the only change to ADR-006's "a scan never follows links found in fetched content".

## Budgets on the 16 GB host

**Memory.** Measured today: `qwen3.5:9b` at 8,192 context takes 7.85 GiB (`/api/ps`). The four running containers take about 116 MiB. `docker stats` shows a 1.93 GiB ceiling, so the OrbStack VM has about 2 GiB. The roadmap puts the GPU working set near 10.7 GB.

| Addition | Hard limit | Expected use (unmeasured) |
|---|---|---|
| SearXNG | 384 MiB | 150–250 MiB |
| Lightpanda | 512 MiB | under 250 MiB at one page at a time |
| discovery-gateway | 64 MiB | under 20 MiB |

The limits add 960 MiB, about 1.05 GiB with today's use, inside the 2 GiB VM. One model stays loaded, with one call at a time. A model of another size routed by the bench must fit the same rule. PR 9 and PR 10 report measured peaks and swap, and stop if the host swaps.

**Time.** One window a night, `DISCOVERY_START_UTC` plus 120 minutes, ending at least 60 minutes before the nightly backup, clear of the Sunday restore drill. The container runs in UTC, so a clock change moves the local time by an hour. At the deadline the run stops and saves its place. Today's scheduler only counts intervals from process start, so the time-of-day trigger is new. A missed window waits for the next night.

Measured on this model (EVO-10a): scoring takes a median 13.1 s (maximum 15.2 s), tailoring 48.3 s (maximum 66.9 s). The discovery figures are estimates until the bench runs.

| Per night, all users together | Cap | Worst case |
|---|---|---|
| Plan calls | 1 per user | about 1 min |
| Classify calls | 150 at ≤ 10 s | 25 min |
| Read calls: alert mail first (at most 20 calls), then pages | 60 at ≤ 60 s | 60 min |
| SearXNG queries | 30, at least 20 s apart | 10 min |
| ATS board checks | 500 | about 10 min |
| Page fetches / renders | 100 / 40, one render at a time | within the fetch time |

Fetching starts first; model work runs as hits arrive. A mail over a cap waits for the next night. A mail read's time is unmeasured. Discovery takes the slot one call at a time, so an interactive request waits at most one call, inside the 180 s slot wait. Newly approved jobs are scored by the normal hourly run.

## Licences: Lightpanda and SearXNG (AGPL-3.0)

This is an engineering reading, not legal advice.

- This repo (MIT) names official images in compose and talks to them over HTTP and CDP. It copies no AGPL code and ships no AGPL binary.
- Running an **unmodified** copy for yourself carries no duty to publish. AGPL section 13 applies when you **modify** the program and others use your version over a network.
- So: pin official images, change behaviour only by flags and mounted config, and don't copy their source (including Lightpanda's IP filter) into this repo.
- If we ever patch either one, or publish an image that contains it, we publish that source under AGPL-3.0 and review this first.
- CI (EVO-17) pulling the image for tests changes nothing.

## Dependencies

| Needed | For | If not ready |
|---|---|---|
| EVO-7 (merged) | Parsers, guarded client | — |
| **EVO-8 posting guard** | Saving any fetched text: PRs 6–10 | Those PRs wait. If the owner wants them sooner, the guard moves into its own PR that EVO-8 then reuses. |
| EVO-8 ATS-id dedupe | Rule 1 | Computed from URLs, as above |
| **EVO-10c** merged, with routing | PRs 7–10 (alert mail now needs a model task) | Those wait |
| EVO-11 targets file | — | Not needed: the block goes in `targeting.yml` |
| EVO-17 | Lightpanda image and CDP client | Whichever lands first adds them |
| EVO-19 | Approval queue | The minimal queue above |

## Acceptance criteria

1. With `DISCOVERY_ENABLED` unset, or no user enabled, nothing new makes a request.
2. Each source has synthetic fixtures for a good reply, an empty one, a changed shape (an error, never "no results"), a rate limit and a refusal. CI needs no network.
3. robots.txt, per-host spacing, caps, redirect re-checks and the deny list are tested.
4. A test shows no path from fetched text or model output to `jobs` or `sources` without an approval. Tests also show that discovery makes only these outbound requests:
   - a search or social query that is a seed query (from the owner's file) or an approved one;
   - a fixed source endpoint, built from code, config and the targets file, plus that source's own cursor, page number or item id, checked for shape;
   - for alert mail, Google's token and Gmail endpoints: the sender query, and reads of the listed messages by id. Nothing named in a mail is requested;
   - the `robots.txt` of a host about to be fetched;
   - one fetch (with its redirect hops, or one render and that page's own subresources through the gateway) of a search-result URL or a link code took from a post or comment, and nothing deeper;
   - an ATS board rebuilt on a fixed host from a validated name.

   **Model output never becomes a URL.** An approved model query is sent only as an encoded parameter of a fixed endpoint. A list number the model returns selects a link for the owner to see, and is not fetched.
5. Model queries can't leave the allowed shape. Read results can't contain a URL that isn't in code's link list. Unquoted values are dropped.
6. On the live host, from the `search` and `render` networks: `app:8080`, `scanner:8081`, `garage:3900`, `host.docker.internal` (ports 8080 and 11434), a tailnet address and a direct public address are all unreachable, and the gateway refuses the private ones. The script is committed and its output has no host names.
7. Dedupe: each of the three rules has a test, and approving a known posting creates no second job.
8. The three tasks run in `ai-bench` on synthetic cases in CI, injected pages and mail included. A real host run reports numbers only.
9. A run stops at its deadline, and an interactive AI request made during a run succeeds. Measured peaks and swap are in the PR.
10. Required credit and apply links show for Adzuna, Arbeitnow, Himalayas and Remotive rows.
11. No PII, and no real company, location or channel names, in the repo, fixtures, logs or PR text. The one exception is the alert allowlist's service addresses, in code. Run reports on a PR hold counts only.
12. Each PR passes the checks in `AGENTS.md` for the surfaces it touches. No Playwright for new tests.
13. Alert mail, each point with a test:
    - a message that fails any sender rule makes no model call, including a forged lower `Authentication-Results` header, two `From` addresses, a DMARC fail and a missing result;
    - the captured model request has no tools, headers, subject or URL, and none of the invented owner's addresses, names or `redact` entries;
    - unquoted values and invented link numbers are dropped;
    - mail output creates only job suggestions, changes nothing else, and causes no request;
    - no mail body or model reply is in the database, the AI cache or the logs, failed reads included;
    - the planner input holds no job that came from alert mail;
    - nothing from the existing thread and calendar sync reaches a model.

## Docs impact

- New **ADR-008** "AI-led discovery": no tools, code navigates, approval queue, gateway isolation, robots scope.
- `docs/trust.md`, in PR 3: a discovery section; the cases where section 3's "never follows links" and "no redirects" change; what search services learn.
- `docs/trust.md`, **in PR 7** (the alert-mail amendment):
  - Section 3, "Synced email and calendar text": the bullet stays true for synced threads and calendar events, and says so.
  - A new bullet beside it: "**Job-alert mail** is the one kind of email an AI model reads. Only mail from three allowlisted alert senders that passes Gmail's own authentication check. Only its body, with the user's addresses and name removed as far as code can, and no URLs. It goes to the local model, which has no tools, under the same schema and quote checks as postings. The result is an untrusted job suggestion that the user must approve. Nothing in the mail is fetched, and the body is not stored."
  - Section 2, Google scopes: the new full-message read for those senders, and the Limited Use statement.
- `README.md` and Settings: the Limited Use statement (PR 7).
- `docs/architecture.md`, `docs/glossary.md` (hit, suggestion, seed query, discovery gateway), `README.md`, `.env.example`, `docker-compose.yml`, `deploy/searxng/`, the Trivy gate.
- `project/evolution.md` (PR 1): record that Telegram is dropped, Lever's index gap, Comeet's deferral, and that the local model reads alert mail.

## Owner decisions (2026-11-30)

The owner accepted all 13 proposed answers, and changed 10.

| # | Topic | Decision |
|---|---|---|
| 1 | Telegram | **Dropped.** No channels are asked for or configured. A channel's job can be added by hand with Quick add. |
| 2 | Targets file | Proposed defaults: search the current `roles.primary` and `roles.secondary`; **every source stays off until its PR is deployed**. The owner fills in the `discovery:` block on the host later: locations with country codes, remote, Mastodon instances and tags, sources, and any `redact` entries. It stays out of git. |
| 3 | robots.txt scope | Documented APIs follow their own terms and limits. robots.txt governs every page fetch. |
| 4 | Adzuna | Off until the owner has read its terms, when creating the key. Then check the account's limits and set our cap below them. |
| 5 | Remotive | Built last in PR 2. Dropped if the dry run shows nothing for the targets. |
| 6 | Arbeitnow | Built. Turned on only if the dry run finds matches. |
| 7 | SearXNG engines | Low-volume personal use. A short engine list, reviewed in PR 9; at most 30 queries a night; drop an engine that shows a CAPTCHA, and never solve one. |
| 8 | Bluesky | Unauthenticated search while it answers. Off on the first 401 or 403. |
| 9 | Comeet | No provider now. If an approved board needs one, read only its public hosted page. |
| 10 | Job-alert mail (**changed**) | **The local model may read it.** `trust.md` is amended in the PR that adds alert parsing. Only the three allowlisted senders, verified by From domain plus the DKIM or authentication result where Gmail exposes it. No tools; the same schema and quote checks as postings; output is untrusted suggestions only. The owner's address and name are removed or ignored where practical. Invented fixtures stay the only committed examples. Code may stay as a fast path for a stable layout, with the model as the general reader. |
| 11 | Approval | Every job, board and query, with the nightly caps. Automatic acceptance may be revisited after a few weeks of numbers. |
| 12 | Window | Starts 00:30 local, set in UTC. A household user's run happens only if their own file enables discovery. |
| 13 | Licences and size | Two unmodified AGPL images and about 10 small PRs. The estimate is now about 7,600 lines with tests (decision 10 adds work). PR 2's dry run is the point to cut sources. |

### How decision 10 is applied (approved with this spec)

The author proposed these within decision 10, and the owner approved them. Details are in [Alert mail](#alert-mail).

- The allowlist is **exact sender addresses**, which is stricter than the From domain.
- **No authentication result means the mail isn't read.** There is no fallback to the From line.
- **No code parser in the first version.** The model reads all three senders.
- No person other than the user, and no cloud coding agent, reads real mail. A host command prints structure only, plus the services' repeated `From` addresses.
- Those service sending addresses are committed in code, in this public repo. They are the one exception to the no-real-address rule.
- Stored mail links are trimmed to the part that carries the job id.
- The Limited Use statement goes in `README.md` and Settings.

## Later decisions (2026-11-30)

Made after approval. Where they differ from the text above, they win. Details are in [plan.md](plan.md).

| Topic | Decision |
|---|---|
| Title filter | In the `discovery:` block: role families on titles; excluded level words; a highest level number (2); a years tolerance (1). |
| Gateway | Our own binary stays, as designed. A third-party proxy image was proposed and refused. |
| Remotive and Adzuna | Both stay. Remotive's terms forbid automated access to its site, so only its documented API is read. |
| Remotive alerts | **A fourth alert sender**, at the owner's direction. Where decision 10, Alert mail and Docs impact say "three", PR 7 rewrites them. Its address is set the same way as the others: the host check finds it and the owner confirms it. |
| Alert mail reading | `mail-parser` over `format=raw`, with a size cap per message and no attachments, before parsing. |
| Bluesky and Mastodon | Decided after the HN counts. Nothing is built or configurable until then. |
| PR 10 | Split: pages without a browser first. Lightpanda only if the count of pages with no usable text justifies it. |
| Lines of code | A budget per PR, in plan.md. |

