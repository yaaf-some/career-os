# Discovery: enable a provider, read a run, pause it

Discovery pulls new postings from public job-board APIs into the board as `pending_triage` (ADR-025). It is **off** until you open a provider. Nothing here names a company or a board; the boards are yours, in the `sources` table.

## What is on by default
Migration `0006_discovery` adds one policy row per provider (`greenhouse`, `lever`, `ashby`, board `''`), with `enabled = 0` and `terms_status = 'unclear'`. Until a row says `enabled = 1` **and** `terms_status = 'read'`, no source for that provider is queued or fetched. The database refuses `terms_status = 'forbidden'` together with `enabled = 1`.

Migration `0015_more_ats_providers` adds three more company-board providers the same way, disabled and unclear: `smartrecruiters`, `workable` and `recruitee`.

### Providers

| Provider | Board token | Endpoint | Notes |
|---|---|---|---|
| `greenhouse` | `boards.greenhouse.io/{token}` | `boards-api.greenhouse.io/v1/boards/{token}/jobs`, one detail call per new posting | Documented, keyless |
| `lever` | `jobs.lever.co/{site}` | `api.lever.co/v0/postings/{site}?mode=json&limit=100` | Documented, keyless |
| `ashby` | `jobs.ashbyhq.com/{name}` | `api.ashbyhq.com/posting-api/job-board/{name}` | Documented, keyless |
| `smartrecruiters` | `jobs.smartrecruiters.com/{CompanyId}` (case matters) | `api.smartrecruiters.com/v1/companies/{CompanyId}/postings?limit=100`, one detail call per new posting | Public Posting API. A board over 100 postings is read in part (`isComplete` is false), so nothing is treated as gone from it |
| `workable` | `apply.workable.com/{account}` | `apply.workable.com/api/v1/widget/accounts/{account}?details=true` | The careers-widget feed, not in Workable's API reference: best effort, fails closed on a shape change |
| `recruitee` | the subdomain of `{company}.recruitee.com` | `{company}.recruitee.com/api/offers/` | Recruitee's docs say a token issued by the company is required from 2027-02-10; after that the board answers 401, which is recorded as `HTTP 401` and not retried |

Add a board in the app with its careers link; the token is read from the link (the first path segment, or the subdomain for Recruitee).

### Feeds

Feeds are job lists across many companies (`apps/worker/src/discovery/feeds.ts`, processed by `feedProcess.ts`). Migration `0016_feeds` adds their policy rows, **disabled and `unclear`**, and one `sources` row per feed or category (ids `feed-*`, switched on, so opening the policy is the only step). They run through the same queue, gate, daily cap, back-off and location rule as the boards. What differs:

- **Title terms.** A feed posting is saved only when its title names one of the source's terms (whole words): by default the role families in `FEED_DEFAULT_TERMS` (platform, DevOps, SRE, cloud, and the customer-facing titles from ADR-021). The owner's title gates (`excludedTitleTerms`, `seniorTitleTerms` in the scoring config, plus the default senior words) drop titles here too, before anything is written. A job-board posting or discovered intake with such a title is saved but marked read at once (no model call, dropped in scoring, brought back with "the filter was wrong"). To set a source's own terms, put JSON in `sources.options_json`, for example `{"terms": ["platform engineer", "sre"]}`; `{"terms": []}` keeps every title.
- **`source_type = 'discovery'`,** the posting's own company, and the feed's own page as the job link (the link back the feeds ask for). A feed never overwrites a job held by the owner or another source, and it skips a posting that is already saved under another link: the same company and title at a compatible place, or a title that close (`matchAmong` in `apps/worker/src/intake/match.ts`, the same check Add a job uses; a "similar" match is skipped too). A feed list is never complete, so the gone check (§4c) does not apply to feed jobs.
- **Keys.** Adzuna and USAJOBS need the owner's keys; without them the scan ends as `not configured: <names>` with no fetch.

| Provider | Source rows | Endpoint | Cap a day | Notes |
|---|---|---|---|---|
| `remoteok` | `feed-remoteok` | `remoteok.com/api` | 24 | Remote only. Link back and name Remote OK. |
| `remotive` | `feed-remotive-{devops,software,support}` (board id is the category) | `remotive.com/api/remote-jobs?category=…` | 4 | Remotive's stated limit is 4 calls a day; the list is delayed 24 hours. Link back. |
| `weworkremotely` | `feed-wwr-{devops,support,backend}` (board id is the RSS category) | `weworkremotely.com/categories/{slug}.rss` | 24 | RSS, parsed by code. Terms not yet read (the page was blocked when researched). |
| `hn_hiring` | `feed-hn-hiring` | Algolia HN Search: the newest `whoishiring` "Who is hiring?" story, then its comments | 20 | Two calls a scan. Only top-level comments whose first line reads `Company \| Role \| Place` are read; the rest are left for later. |
| `adzuna` | `feed-adzuna` | `api.adzuna.com/v1/api/jobs/us/search/1`, within 40 miles of the home's `base` when a home is set (otherwise US-wide), last 14 days | 25 | Needs `ADZUNA_APP_ID` and `ADZUNA_APP_KEY`. The description is a snippet; Adzuna's predicted salaries are dropped. |
| `usajobs` | `feed-usajobs` | `data.usajobs.gov/api/search`, IT (2210) and computer engineering (0854), within 50 miles of the home's `base` when a home is set (otherwise nationwide) | 50 | Needs `USAJOBS_API_KEY` and `USAJOBS_EMAIL` (USAJOBS asks for the email as the User-Agent). No title terms: the job series does the narrowing. |

**Setting the keys (owner step).** Get an Adzuna app id and key at developer.adzuna.com and a USAJOBS key at developer.usajobs.gov (it is sent to your email). Set them as Worker secrets `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, `USAJOBS_API_KEY` and `USAJOBS_EMAIL` in Cloudflare, once ([secrets.md](secrets.md), "The app's own keys"); GitHub never holds them (ADR-046), and every release keeps them. An unset one leaves its feed off.

## 1. Read the terms, then open a provider (owner step)
Discovery reads only what a provider's terms allow. Before enabling a provider:

1. Open the provider's public job-board API docs and its terms of use. The attribution URL for each row is in `source_policy.attribution`.
2. Confirm that automated reading of the public job-board API is allowed. If it is not, or you cannot tell, leave the row disabled. Pasting postings by hand is always allowed.
3. Record the date you read the terms, then set the row. From the database console (`cf d1 query <database-id> --sql "..."`), with a `WHERE` on the provider only:

   ```sql
   UPDATE source_policy SET terms_status = 'read', enabled = 1, daily_cap = 200 WHERE provider = 'greenhouse' AND board = '';
   ```

   Change the provider name for any other provider (`lever`, `ashby`, `smartrecruiters`, `workable`, `recruitee`). Each change is a production write, so it needs your go-ahead, and it is not a code change.

To close a provider again, set `enabled = 0` (or `terms_status = 'unclear'`). Queued tasks for it then fail at their next claim without a fetch.

## 2. Enable a source
A source is scanned only when its own row is enabled too. Add it in the app (`POST /api/sources`) with its provider and careers link, or flip it in the Sources list (`PATCH /api/sources/:id`). Use the provider's own board link. Nothing is fetched until the next tick.

## 3. Scan now
"Scan now" (`POST /api/sources/scan`, optional `source_id`) queues a high-priority scan for every readable source, or for one. It returns `202 {queued, status}` at once; the scan runs on the next 15-minute tick. Queueing a source that is already queued adds nothing.

## 4. Read a run
- **Sync runs:** `GET /api/sync-runs` lists `run_type = 'discovery'` with `status` (`running`, `succeeded`, `partial`, `failed`), the counts `items_fetched`, `items_ingested`, `items_filtered` and `items_errored`, and `error_message`. A `failed` run with `rate limited (HTTP 429); backing off` is not an error to fix: the next attempt waits for the server's `Retry-After`. `blocked (HTTP 403)` means the provider refused the request; the task is closed and is not retried.
- **Per source:** `GET /api/sources` shows `last_scanned_at` and `last_error` (`rate limited`, `HTTP 403`, `some postings could not be read`).
- **Queue:** `SELECT state, count(*) FROM fetch_tasks GROUP BY state` shows what is queued, leased, done or failed. A task `queued` with a `lease_expires_at` in the future is waiting out a back-off.
- **Usage:** `SELECT metric, value FROM usage_daily WHERE day = date('now') AND metric LIKE 'fetch.%'` shows today's requests per provider, against `daily_cap`.
- **Logs:** the Worker logs one `discovery_task` line per task with counts and status only: no URLs, no posting text.

## 4b. What the lists hide (lib/visibility.ts)

Two named rules in `apps/worker/src/lib/visibility.ts`, both reversible, neither deletes a row:

- `MIN_MATCH_SCORE` (65): a scored posting under it is off Today and the board. Rescoring or lowering the number brings it back.
- Location relevance: the owner's home is a setting, the optional `location` in the profile config (`config_versions`, loaded with the import-profile tool), never a value in this repository. It holds `base` (the place feeds search near, such as `"Denver, Colorado"`), `area` (place words that count as home), `remoteOk` (remote regions that include home, such as `"US"` or the home state) and an optional `state` (`code` and `names`; a "City, ST" in the home state but outside `area` counts as elsewhere). With a home set, discovery never saves a posting whose every listed place is clearly elsewhere (other states, countries or cities, or remote limited to another place), and the lists hide any already saved. Missing or ambiguous locations ("Hybrid", "United States") are kept. With no home set, every location is unknown: nothing is dropped or hidden for its place, and Adzuna and USAJOBS search without a place. To recognise another place as elsewhere, add it to `ELSEWHERE_WORDS` in `apps/worker/src/lib/visibility.ts`.

Rows you shortlisted, sent or added by hand are never hidden.

## 4c. Removed and gone jobs (migration 0014)

Removing is soft: `archived_at` and `removed_reason` are set, the row, score and history stay, and every list, Today, scoring and extraction skip it. A rescan finds the same canonical key, so a removed job is never inserted again.

- `owner`: Remove from list on the job sheet (`POST /api/jobs/:id/remove`, Undo is `POST /api/jobs/:id/unremove`). A job with an application is refused (409 `JOB_TRACKED`): close it in the tracker instead. Adding the same link by hand restores it.
- `gone`: a scan that read a board's whole list (not split across ticks) and finds a job it saved earlier missing marks it gone. Skipped for jobs you shortlisted or sent, when the list is empty, and when more than half of a board's open jobs (boards with 4 or more) would vanish at once (logged as `discovery_gone_skipped`). If the posting is listed again, the job returns automatically.

To list what was removed: `SELECT id, title, removed_reason FROM jobs WHERE removed_reason IS NOT NULL;`. To restore by hand: `UPDATE jobs SET archived_at = NULL, removed_reason = NULL WHERE id = ?`.

## 5. Pause discovery
- Pause everything: `UPDATE source_policy SET enabled = 0;` The daily enqueue and the ticks then queue and fetch nothing. Queued tasks fail at their next claim.
- Pause one source: flip it off in the Sources list.
- Stop a runaway: `UPDATE source_policy SET daily_cap = 0;` makes each provider defer its tasks to the next UTC midnight.

## Limits
- One task per 15-minute tick, at most 18 postings written per task, one detail call per Greenhouse posting. A board with more new postings is finished over later ticks.
- Lever lists are requested with `limit=100`. A board with more than 100 postings is truncated until pagination is added.
- Ashby's public API includes descriptions in the list, so the list response is larger; it is read with the same size cap.
- Change detection for Lever uses the title, location, workplace type and description length, because Lever's list has no documented update time. A text-only edit that keeps the length is not seen until something else changes.
