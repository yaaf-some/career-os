# EVO-7: lean Rust static scanner

**Status:** In Progress (approved 2026-11-30; the owner accepted all 7 proposed answers). Code and docs are done; AC6 waits for the shadow run after deploy.
**Linear:** JOB-14 (roadmap id `EVO-7`, Track C). Direction: `project/evolution.md` as revised in PR #64 (merged).
**Replaces:** the line-by-line Node port approved earlier, now discarded (about 8,000 lines for 3 providers).

## Problem

Scans run in a Node sidecar (`scanner/`). Live usage is 56 boards: Greenhouse 38, Ashby 14, Lever 3, Paylocity 1. We need an in-process Rust scanner for those boards. It is built and compared with Node now; EVO-8 switches to it.

`integrations/scanner.rs` has Greenhouse, Ashby and Lever fetchers that only tests call. They have no network guard, and their fields differ from what live scans store today.

**Paylocity does not use JSON-LD in Node.** `paylocity.mjs` reads one `window.pageData = {...}` script on the board page, which lists every posting. The list has only a short snippet, so Node stores no description. A JSON-LD reader alone cannot list this board. Whether the posting detail pages carry `JobPosting` ld+json is **unverified**.

## Goals

- **A directory module, `crates/api/src/scanner/`, not a new crate.** It uses `ScannedJob`, `canonicalize_url_key`, `board_link` and `AppError`, which live in the API crate. A crate would have to move or copy them, and it has no second user.
- The old fetchers move into the module and leave `integrations/scanner.rs`. That file keeps `ScannedJob`, the URL key, Reddit and the sidecar client.
- Output is `Posting { job: ScannedJob, ats_id: Option<String> }`. EVO-8 uses `ats_id` for dedupe. No migration.
- **Board resolution:** `board_link::board_url(provider, careers_url, board_id)` gives the host and board name. No second set of URL rules. Any other URL goes to the JSON-LD reader.
- **A failed read is never an empty board:** a changed response shape, or a page with no `JobPosting`, is an error for that board.

### Fields (only what ingest stores)

`company` is the source name, `source_type` is `ats_board`, and `canonical_key` is `canonicalize_url_key(url)`. `posted_at` uses the exact format saved rows hold, from Node's `toISOString()`: `to_rfc3339_opts(SecondsFormat::Millis, true)` (`2026-11-25T12:00:00.000Z`). `jd_text` is plain text, capped at 20,000 characters. A posting without a URL or title is skipped.

| | Greenhouse | Ashby | Lever | Paylocity |
|---|---|---|---|---|
| Request | `boards-api…/jobs?content=true` | `api.ashbyhq.com/posting-api/job-board/{b}` | `api[.eu].lever.co/v0/postings/{b}?mode=json` | board page `window.pageData` |
| `url`, `title` | `absolute_url`, `title` | `jobUrl`, `title` | `hostedUrl`, `text` | `/Recruiting/Jobs/Details/{JobId}`, `JobTitle` |
| `location` | `location.name`; if it is only a work model ("Hybrid"), add `offices[]` | primary and secondary places with city and country, plus "Remote", joined ` · ` | `location` and `allLocations`, plus "Remote", joined `; ` | `LocationName`, else city and state; empty if hidden; plus Remote/Hybrid |
| `workplace_type` | inferred | `workplaceType`, then `isRemote`, then inferred | `workplaceType`, then inferred | `IsRemote` and `IndeedRemoteType` |
| `posted_at` | `first_published` (**old Rust: `updated_at`**) | `publishedAt` | `createdAt`, epoch ms (**old: none**) | `PublishedDate` |
| `jd_text` | `content`, double-encoded HTML to text (**old: raw HTML**) | `descriptionPlain`, else the HTML | intro, `lists[]` and `additionalPlain` (**old: intro only**) | none, as in Node |

Paylocity drops `IsInternal` postings. Its board URL is rebuilt from a validated GUID.

### Generic JSON-LD reader

- Reads every `application/ld+json` script: a single object, an array or `@graph`, with `@type` equal to or containing `JobPosting`.
- Maps `title`, `description`, `datePosted`, `jobLocation.address`, `jobLocationType` (`TELECOMMUTE` is remote), `identifier` and `url`. A `url` that is missing or not http(s) becomes the page URL.
- Node has no generic equivalent, so it has **no shadow baseline**. Fixtures are its only test.

### Posting-detail fetch

`fetch_postings(items)` returns today's statuses (`ok`, `gone`, `empty`, `unsupported`, `error`). A Greenhouse, Lever or Ashby reference (including `?gh_jid=` with a source hint) goes to the fixed API host, as in Node. Any other URL goes to the JSON-LD reader (Question 2). That fallback also gives Paylocity descriptions **if** its detail pages carry ld+json.

### Guarded HTTP client

- A separate `reqwest::Client`. The existing one calls the sidecar on a private address, so it cannot be guarded.
- GET only, https only, default port only, no URL credentials, `.no_proxy()`, 30 s timeout (Ashby is slow).
- **No redirects.** Paylocity's 302 to `/Recruiting/Jobs/JobNotFound` means the board is gone.
- A `reqwest::dns::Resolve` refuses a name if **any** of its addresses is not public. IP-literal hosts are checked before the request, because reqwest does not resolve them.
- IPv4 refused: `std`'s loopback, private, link-local, multicast, broadcast, unspecified and documentation ranges, plus `0/8`, `100.64/10` (CGNAT), `192.0.0/24`, `198.18/15` and `240/4`.
- IPv6 is an allowlist: IPv4-mapped addresses are checked as IPv4. Otherwise only `2000::/3` passes, without `2001::/32`, `2001:db8::/32` and `2002::/16`. This also blocks loopback, ULA, link-local, multicast and NAT64.
- Body cap, enforced while reading: 32 MiB for ATS APIs, 5 MiB for pages (Question 5).
- One retry on 429 or 503. `Retry-After` (seconds) is honoured up to 30 s; the default is 2 s. At most 4 boards at once (`JoinSet` and `Semaphore`).
- **No DNS cache, token bucket or response cache.** 56 boards use a few hosts, with pooled connections. Ashby has no single-posting API, so a detail batch keeps each board it read in a local map until the call returns.

### Dependency

One new crate: **`html5gum` 0.9.2** (MIT), a WHATWG HTML tokenizer. `cargo tree` shows **no transitive dependencies**. A probe confirmed that it decodes entities, reads `<10 engineers` as text, and returns `script` and `style` contents untouched whatever the tag's case. The last point **needs `DefaultEmitter::naively_switch_states(true)`**, which the probe used. So it covers entity decoding, HTML to text and ld+json extraction, with no entity table, tag stripper or regex. Not chosen: `htmlize` and `html-escape` (sold as entity codecs, so tag stripping and script finding would stay ours), `html2text` (27 crates) and `scraper` (43), which both build on `html5ever`. Maintenance, from crates.io: 0.9.2 came out on 2026-11-18, after releases on 2026-11-04 and 2026-10-27.

### One-off parity check

`career-os-api --scan-shadow [--db <user id>] [--verbose]`, a CLI flag like `--list-dbs`. It adds no route. It runs inside the app container, the only place that reaches the sidecar.

- Opens one database read-only (default: the admin's; `--db` for a household user), with no writes or migrations. It sends enabled sources to both scanners.
- Calls Node with `portalsConfig: {}`. **With the app's usual config, Node silently drops postings older than 45 days**, which would show as "only Rust". (Found while building: this only reaches postings Node can date. It dates none from Greenhouse, Lever or Ashby. See the sidecar note in `plan.md`.)
- Node's set is `accepted` plus `rejected`, per `sourceRef`. Both sides are keyed with Rust's `canonicalize_url_key`.
- Prints per provider: boards, errors on each side, both / only Node / only Rust, the largest response size and time taken. For postings both sides found, it counts differences in title and location; for those in `accepted`, also in workplace type, date, and description (present on one side, or length over 10% apart). Dates are compared as instants, and titles after trimming and collapsing spaces.
- Prints counts only. `--verbose` adds per-board counts and errors, for the owner's terminal. **Only provider totals go in the PR**: company names reveal the job search. Nothing from the run is committed. There is no JSON parity harness. EVO-9 deletes the command with Node.

## Non-Goals

- Wiring Rust into scans, Quick add or description routes. **Rust output has no posting guard, so nothing may ingest it** before EVO-8.
- EVO-8: Tier 0 dedupe and filter (including Node's 45-day age cutoff), the posting guard, `/sanitize` and the switch-over.
- EVO-9: deleting Node. EVO-18: discovery. Reddit already runs in Rust and is unchanged.
- The other 6 providers (add one when a board needs it), salary or department fields, the Ashby embed page, the Greenhouse oversize fallback, JavaScript rendering.

## Acceptance criteria

1. Fixture tests (synthetic "Acme" payloads) cover every cell of the field table, JSON-LD shapes, and the detail statuses.
2. Guard tests refuse each blocked range (including IPv4-mapped), IP-literal hosts, a name with one private address, http, redirects and oversized bodies. They cover the single retry and its 30 s limit.
3. Module and tests were estimated at about 1,300 lines (stop and ask above 1,500), plus about 150 temporary lines for the shadow command. `html5gum` is the only new crate. **Revised 2026-11-30:** the scope came to 2,230 lines. Asked, the coordinator kept the scope and asked for one simplification pass: the cap was meant to stop port-style bloat. Final: 2,172 lines (1,364 code, 808 tests) and 277 temporary lines of shadow code plus 123 of its tests.
4. `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` and `cargo audit` pass. Live scan behaviour is unchanged.
5. ADR-006 records the in-process scanner, which replaces the sidecar plane at EVO-9 (EVO-10 takes ADR-007).
6. Before EVO-8 starts, the shadow run on the live boards meets the bar in Question 6.

## Owner questions

1. **Paylocity?** *Proposed:* add a fourth provider that reads `window.pageData` (about 100 lines with tests). The alternative is to drop the board and add its jobs by hand.
2. **May the JSON-LD reader fetch any public URL?** `docs/trust.md` now says a stored or pasted URL cannot point the server elsewhere. *Proposed:* yes, only for a source the owner added, or on Quick add or Fetch description, behind the guard above. Links found in fetched content are never followed. `trust.md` changes at EVO-8, when this becomes reachable.
3. **Redirects?** *Proposed:* none. Add up to 3 re-checked hops when a real page needs them.
4. **Drop the per-source Ashby embed option?** *Proposed:* do not port it. If the shadow run shows a board that needs it, add it (about 50 lines). Otherwise EVO-8 removes the toggle.
5. **Body cap?** Node's notes record single boards of 13–46 MB. *Proposed:* 32 MiB and a clear error above it, with no fallback. Raise it if the shadow run shows a live board needs more.
6. **Parity bar?** *Proposed:* for Greenhouse, Ashby, Lever and Paylocity: nothing found only by Node, no board that Node reads and Rust cannot, and every other difference explained (one rerun allowed, since boards change).
7. **When does the shadow run happen?** The command must be in the live image. *Proposed:* merge, then the owner approves a normal deploy and the run. Scans still use Node. Fixes go in follow-up PRs.
