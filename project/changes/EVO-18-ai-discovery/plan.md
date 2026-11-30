# EVO-18 plan: small PRs

**Status:** Approved (owner, 2026-11-30). The 13 decisions are in `spec.md`, Owner decisions. **One PR at a time: work stops after each one for the owner's review.** In progress: PR 1a is merged (#75); PR 1b is up for review. The owner decided the lean re-plan's proposals on 2026-11-30: see [Decisions and budgets](#decisions-and-budgets-2026-11-30).

Defaults: current roles; every source off until its PR is deployed. The owner fills in the targets file's `discovery:` block on the host. Telegram is dropped.

## Rules for every PR

- Branch from `main`, one PR each, `CI Gate` green. No force-push, no auto-merge.
- Checks for each surface touched: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`; web: `npm run typecheck`, `npm test`, `npm run build`.
- Tests use invented data ("Acme", `example.com`) and loopback mock servers, as in `scanner/mod.rs`. No network in CI. No Playwright and no screenshot tests.
- Nothing real in git: no company, location, channel or instance names, no captured replies, no mail.
- Each PR is inert until the owner turns it on, and updates the docs it makes true.
- **Libraries:** `AGENTS.md` rule 6. Pin the version, and say in the PR what the library replaces.
- **Line budget:** module plus tests, without fixtures, lock files and docs. **Stop and ask** before going more than 25% over (the EVO-7 lesson). Do one simplification pass before review.
- Before commit: search new and untracked files for PII.

## Order

```text
1a ─► 1b ─┬─► 2 ──────────────┐
          └─► 3 ─► 4 ─► 5     ├─► 6 ─┬─► 7 (also 10c) ───────┐
            EVO-8 guard ──────┘      └─► 8 (also 10c) ─► 9 ──┴─► 10a ┄► 10b
```

PRs 1a–5 save no fetched posting text, so they don't wait for EVO-8. They already deliver new boards, which today's live scan then reads. PRs 7 and 8 also wait for **EVO-10c**, and so do 9 and 10 through them. PRs 8 and 9 don't wait for 7, so a stall on alert mail doesn't hold up search.

| PR | What | Waits for |
|---|---|---|
| 1a | Fetch rules | — |
| 1b | Settings, run config, title and level filter, roadmap note | 1a |
| 2 | API sources, dry run | 1b |
| 3 | Storage, nightly runner, queue API | 1b |
| 4 | ATS index and board probe | 3 |
| 5 | Web: Discovered queue | 3 |
| 6 | Job suggestions from API sources and HN | 2, 5, **EVO-8 guard** |
| 7 | Job-alert emails, read by the local model | 6, **EVO-10c** |
| 8 | Classify and plan tasks, bench | 6, **EVO-10c** |
| 9 | Gateway and SearXNG | 8 |
| 10a | Web pages: guarded GET, ld+json, model read | 9, 7 |
| 10b | Lightpanda, only if 10a's counts justify it | 10a's counts |

## Decisions and budgets (2026-11-30)

The owner asked for a lean pass, and why the plan is so many lines, then decided each proposal.

### Decisions

| | Proposal | Owner's decision |
|---|---|---|
| A | Smokescreen and socat images in place of our own gateway | **Refused.** Our gateway binary stays, with its CI tests, the ports 80 and 443 limit, and refusing a name with any private address. |
| B | Defer Remotive | **Refused.** Remotive stays. See [Remotive](#remotive-findings-and-recommendation-2026-11-30). |
| C | Defer Adzuna | **Refused.** Adzuna stays. PR 2 lists what the owner must accept. |
| D | Decide Bluesky and Mastodon after the HN counts | **Accepted.** No code and no setting for them until then. |
| E | Split PR 10 | **Accepted.** Lightpanda is built only if the count of pages with no usable text justifies it. |
| F | `mail-parser`, so Gmail `format=raw` | **Accepted, with a size cap per message** before the parser runs: raw bytes, and attachments are skipped (PR 7). |
| — | Years tolerance | **1.** |
| — | Line budgets | The lean estimates, adjusted for A, B and C. |

### Line budget per PR

Lines are module plus tests, without fixtures, lock files and docs. **Only PRs 1a and 1b are measured.** The other budgets assume the original estimates were about 1.5 times too low.

| PR | Original | Budget | How the budget was reached |
|---|---|---|---|
| 1a | 600 (all of PR 1) | 656, measured | `robotxt` saved about 80 |
| 1b | | 710 (815 measured) | 450 for settings, and 260 for the title and level filter, which moved here from PR 2 with its code |
| 2 | 900 | 1,240 | with Remotive and Adzuna; stated years, location and drop counts; 260 moved to 1b |
| 3 | 900 | 1,350 | |
| 4 | 600 | 900 | |
| 5 | 600 | 850 | |
| 6 | 700 | 1,050 | |
| 7 | 900 | 1,350 | 1,250 with `mail-parser`, and 100 for Remotive's alerts |
| 8 | 900 | 900 | without Bluesky and Mastodon (D) |
| 9 | 800 | 1,150 | our own gateway (A) |
| 10a | 700 (all of PR 10) | 400 | |
| 10b | | 650, only if built | |
| **Total** | **7,600** | **about 10,550** | about 11,650 with 10b, and Bluesky and Mastodon (450) |

- **Checkpoint:** after PR 6, about 6,750 lines, the app finds boards and API jobs every night. Run numbers can then decide whether 7–10 are worth building.
- **Stop and ask** before a PR goes more than 25% over its budget.

### Why so many lines

- **Tests are about 40%.** In PR 1a's `policy.rs` (596 lines): 252 tests, 272 code, 72 comments and blanks.
- **Most code is our own rules**, which no library supplies. Outside the tests, the same file is the deny list (17 lines), our reading of robots results and `Content-Signal` (79), spacing, caps and back-off (86), the fetcher that checks every redirect hop (109), and 53 lines of imports, constants and helpers.
- So the robots library saved little: hand-written, PR 1a was 737 lines.
- The rest of the plan is much the same: security checks, filters, dedupe, a queue and its page, and per-source error handling.
- The original estimates were too low.

### Libraries

Sizes are new `Cargo.lock` entries against this repo's lock file.

| Use | PR | Replaces, lines saved | Licence | Size | Upkeep |
|---|---|---|---|---|---|
| `robotxt` =0.7.0, parser only | 1a | our robots parser, about 80 (measured) | MIT | 2 crates | released 2026-10-21; **one maintainer** |
| `mail-parser` 1.0.3 | 7 | headers, MIME and charset decoding, about 250 | Apache-2.0 or MIT | 4 crates | released 2026-11-29, so check again at PR 7; 21 contributors, mostly one author; needs Rust 1.98 |
| `tokio-tungstenite` 0.30.0 | 10b | nothing new: the spec already names it. The CDP calls stay ours | MIT | 4 crates | 60 contributors, widely used |
| existing `scanner/html.rs` (`html5gum`) | 7, 10a | a second HTML-to-text path | already in use | 0 | — |

`cargo audit` runs in CI for each crate once it is added. Each new image joins the Trivy gate in its PR.

**Rejected:** `texting_robots` (last release 2023-03-29, one maintainer, 7 crates including old versions); `chromiumoxide` (31 crates, among them a second `reqwest`) and `headless_chrome` (41); `html2text` (16 crates, and we have `html.rs`); a cron or rate-limit crate (one daily start time, and our pacing rules are our own); an XML parser for Remotive's RSS (the JSON API has the same jobs). For the proxy: Smokescreen with socat (A, refused); tinyproxy (it filters client addresses and requested names, not the address a name resolves to); Squid (69 MB, we would still write the ranges, and I did not verify that it dials the address it checked).

## Remotive: findings and recommendation (2026-11-30)

Counts only. Read on 2026-11-30.

**Their Terms of Use decide it** (the page says "Last updated: March 2026"). Section 8 forbids using "automated means to access the Site or extract data without our written permission". It also forbids republishing listings, and commercial use of subscription data, "building a database of job listings" among the examples. `robots.txt` allows the sitemap and the category pages, but that is not permission under the terms.

**What they offer for reuse:** the public API and RSS feeds. The feed page says "Anyone can use our feed". The API page grants access "so that developers can share our jobs further"; neither page speaks of private reading. Conditions: link back to the Remotive URL and name Remotive; don't submit the jobs to third-party sites; don't use them to collect sign-ups. API: about 4 calls a day at most, more than 2 a minute is blocked, jobs are 24 hours late. `robots.txt` disallows `/api/*`; a documented API follows its own terms (decision 3).

| Path | What I found |
|---|---|
| Public API and RSS | A small sample. All-jobs feed: **16 items**, 0 to 27 days old, median 19. DevOps category feed: **0**. Software development: 4. Information technology: 1. All of those are among the 16. The coordinator's check of the API found 15. The category feeds are at `/remote-jobs/feed/<category>`; the shorter addresses tried earlier are not the documented ones. |
| Sitemap and category pages | **Ruled out by the terms.** I did not fetch the sitemap. Before I had read the terms, I fetched one category page (legal jobs) from a homepage link I took for a legal notice: 20 job links in the served HTML, no `JobPosting` markup, no machine-readable dates, and "Unlock all jobs" 11 times. I did not measure freshness. |
| The full catalogue | Their pages advertise far more jobs for members: "70,000+" on the feed page, and "140,560 more jobs waiting" on the homepage. The terms price membership at €21 a month or €89 a year. The app must not automate the website search that shows them. |
| Alert emails | I found no public page with the sender, frequency or content, and **I read no mail**. The site has a "Create Job Alert" form that asks for an email address, and the terms also list job alerts as a subscription feature. PR 7's host check finds the sender and format. |

**Recommendation:**

1. **Alert emails are the main path (PR 7).** At the owner's direction, Remotive joins the alert plan as a **fourth sender**. No address is committed now: the host check finds it and the owner confirms it. About 100 lines. This changes "three senders" in decision 10, in Alert mail and in the `trust.md` wording; PR 7 rewrites those. My reading, not legal advice: reading your own alert mail doesn't access their site, no link is fetched, nothing is republished, and the use is personal. The app does keep a private list of suggested jobs, so read section 8 against that. **What the alerts carry for a free reader is unknown.**
2. **Keep the API as a cheap extra:** one call a day, about 150 lines, already in PR 2's budget, with the credit and link-back. Expect little (16 jobs at most today, none in DevOps). JSON needs no new crate; RSS would need an XML parser for the same jobs.
3. **Don't build the sitemap or category pages** (0 lines), unless Remotive gives written permission. Their API page also mentions a paid private API. Meanwhile, a job found on the website can be added with Quick add.
4. **PR 1b adds Remotive to the deny list**, except the documented API, so a search result can't send our page fetcher there.

## PR 1a: fetch rules (no new requests in production)

- [x] `discovery/policy.rs`: `robots.txt` (RFC 9309) through `robotxt`, with our own reading of `Content-Signal` and a per-run cache; per-host spacing, `Crawl-delay` and nightly caps; back-off on 429 or 503; the deny list; the honest user agent.
- [x] `scanner/http.rs`: an opt-in "follow up to 3 redirects" call that reruns the address check and a caller's check on every hop. `get` doesn't change.
- **Tests:** robots groups, longest match, `*` and `$`, 4xx against 5xx, a size cap; `Content-Signal: ai-input=no` marks a page's text as closed to the model (the PRs that read pages test that no call carries it); spacing and caps with paused time; a redirect to a private address, http or a denied host is refused, and so is a fourth hop.
- **Verify:** Rust checks; existing scanner tests unchanged.

## PR 1b: settings and the title filter (no new requests in production)

- [x] `project/evolution.md`: record the 2026-11-30 decisions (Telegram dropped, Lever's index gap, Comeet deferred, the local model reads alert mail), the library choices, the filter direction and Remotive's terms.
- [x] `discovery/settings.rs`, `profile/mod.rs`: the `discovery:` block on `TargetingConfig`, `redact` included; every source defaults to off; validation called from `profile/rules.rs`. No Telegram, Bluesky or Mastodon setting. No error repeats a value from the block.
- [x] `discovery/filter.rs`, the title and level filter (owner direction, 2026-11-30). No job-title list is in code.
  - `role_families`: a broad list, matched on titles as whole words. Empty means `roles.primary` and `roles.secondary`.
  - `excluded_levels`: by default senior, staff, principal, lead, manager and director.
  - `max_level` (default 2): a title whose **lowest** level number is higher is dropped, so III and above go, and "II/III" stays. A level is I to VI, `L3`, "level 3", or a single digit that ends the title.
  - Junior, associate, entry-level, graduate, I and II stay.
  - Exclusions from `scanner_filters` apply too. The live scan's use of them doesn't change.
  - `years_tolerance` (default 1) is read here and applied in PR 2.
- [x] `routes/rules.rs`: saving targeting rules without a `discovery:` block (or with `null`) keeps the current one. App rules replace the whole file (ADR-004). Once they exist, an edit to `targeting.yml` does nothing until it is imported, and an import replaces all targeting rules; `.env.example` and the PR say so.
- [x] `config.rs`, `.env.example`: `DISCOVERY_ENABLED=false`, `DISCOVERY_START_UTC=00:30`, `DISCOVERY_WINDOW_MINUTES=120`. A bad value keeps discovery off and logs a warning that names the variable.
- [x] `discovery/policy.rs`: Remotive's pages join the deny list; the documented API doesn't.
- **Tests:** a file with no block, an empty one, a full one with `telegram` and `mastodon` reported as lost; bad values named and never repeated; a wrongly shaped block never puts a value into an error or warning; the block reaches no prompt digest and no scanner request; each filter rule and kept level; saving in the app keeps `discovery:`, a save that carries one replaces it, an import takes the file as it is; the env values.
- **Verify:** Rust checks; OpenAPI export.

## PR 2: API sources and a dry run (saves nothing)

- [ ] `discovery/sources/{arbeitnow,himalayas,adzuna,hn,remotive}.rs`, each returning one `RawHit` type, with its credit and apply-link rule.
- [ ] The rest of the deterministic target filter: location, and **stated** required years above `candidate.years_of_experience` plus `years_tolerance`, added to PR 1b's title and level rules. Each dropped hit counts under **one** rule, the first in a fixed order that drops it (role family, level, exclusion, then these), so a total can be explained. Only counts are kept, for EVO-11 and EVO-19 to reuse. EVO-11's other gates (work authorization, dealbreakers, the daily cap) are not built here.
- [ ] Remotive: its documented API, **once a day**, with the credit and the link back ([findings](#remotive-findings-and-recommendation-2026-11-30)).
- [ ] API calls don't go through `Fetcher::page` (PR 1a), which applies robots.txt to every request: documented APIs follow their own terms (decision 3). They keep the deny list, the address check and the pacer.
- [ ] `--discovery-dry-run [--db <id>] [--source <name>]`: **counts only** per source (rows, matching, known ATS). It writes nothing.
- **Tests for the filter:** the years and location rules; a posting with no stated years stays; the counts add up.
- **Tests per source:** good, empty, changed shape, 429, 401 or 403; paging stops at its cap; Adzuna keys never appear in errors or logs; HN reads only new comment ids.
- **Verify:** Rust checks. After an owner-approved deploy, one dry run. Only counts go on the PR. **The owner decides which sources stay.**

**Adzuna: what the owner must accept before PR 2 uses it.** From its [API terms](https://developer.adzuna.com/docs/terms_of_service), read 2026-11-30. Registering means agreeing to these **and to Adzuna's general Terms and Conditions** (`adzuna.co.uk/terms-and-conditions.html`). **I have not read the general terms:** that site refused my request (403). Read them in a browser when signing up.

1. **Use:** a personal job search is permitted (also publishing listings or salary estimates, and research). Anything else needs written agreement, and use by or for an organisation has its own trial and licence rules.
2. **Free tier:** the key is free, with no payment details, and the free tier "is intended for evaluating the API". Paid plans exist for personal use at higher volumes. The limits show in the account, and Adzuna may change them.
3. **Attribution:** each displayed ad carries an "Adzuna" label of at least 116×23 pixels, with "Adzuna" linked to adzuna.co.uk or the local domain.
4. **"Direct all queries via Adzuna."** Contacting a third party, "even where they provide listings content", breaks the terms and ends access at once. The wording is broad. The safe reading: apply only through Adzuna's link, and don't contact the employer about an Adzuna listing by any other route. The app keeps that link and starts no contact.
5. **One account:** more than one account for a person or entity is misuse. The terms don't say whether a household may share one key.
6. **Confidential information:** Adzuna's definition includes its software, technology, specifications, guidelines and **documentation** about the programme, and performance statistics it gives you. This repository is public, so it must hold none of their documentation and no real replies.
7. **Ending:** Adzuna may suspend access at its discretion, and either side may end the agreement. Then all Adzuna data must be removed (`discovered_via` finds it).
8. **Changes:** Adzuna may change the terms at any time.

## PR 3: storage, nightly runner and queue API

- [ ] Migration (next free number): the six `discovery_*` tables and `jobs.discovered_via`.
- [ ] `discovery/store.rs`: runs, source state, suggestions with unique keys, caps, expiry, the three dedupe rules.
- [ ] `scheduler.rs`: a time-of-day trigger from UTC, a hard deadline, resume from cursors, users one after another, one run at a time.
- [ ] `routes/discovery.rs`: list, approve and reject; approval adds a `sources` row (board), calls `ingest_scanned_jobs` (job) or marks a query approved.
- [ ] **ADR-008** and the `trust.md` discovery section.
- **Tests:** migration on a seeded database; trigger times across midnight and after a restart; the deadline; each dedupe rule; approving twice creates one row; a rejected key never returns; another user can't read or approve; a write without `X-CareerOS-Client` is refused; hit expiry.
- **Verify:** Rust checks; OpenAPI export.

## PR 4: ATS index and board probe

- [ ] `discovery/ats_index.rs`: newest crawl from `collinfo.json`; paged reads for the fixed prefixes in the spec; validated board names (`board_link`, `is_slug`, GUIDs for Paylocity); once per crawl, resumable, 24 h back-off on 503.
- [ ] `discovery/probe.rs`: up to 500 boards a night, oldest first, through the EVO-7 parsers; saves counts only; a board with matches becomes a board suggestion.
- **Tests:** index fixtures (JSON lines, a bad line, a 404 "no captures", 502 and 503); non-board paths and invalid names dropped; saved and rejected boards skipped; **no column holds posting text** (asserted on the database); a failed read is not "no match".
- **Verify:** Rust checks. Live: one night, counts only on the PR (candidates, checked, matching).

## PR 5: web queue

- [ ] Start with `npx -y modern-web-guidance@latest search "<task>"`.
- [ ] `web/src/features/sources/`: the **Discovered** section (board, job and query rows, quotes, flags, host, credit, approve, reject, selected batch), last-run line and source states. `web/src/api/`, and a "discovered" badge on jobs.
- **Tests:** Vitest for each kind, keyboard approve and reject, hostile strings rendered as text, non-http links not linked; `uiContract`, `tokenContrast` and `no-html-sinks` pass. Update the API fixtures.
- **Verify:** web and Rust checks. By hand: light and dark, desktop and installed iPhone PWA. PR ends with `### Modern Web Guidance`.

## PR 6: job suggestions from API sources and HN

- [ ] Pass all fetched text through **EVO-8's posting guard** before storage.
- Only the sources the owner keeps after PR 2's dry run get job suggestions.
- [ ] Hits, filter, dedupe and routing for PR 2's sources. A known ATS URL goes to the probe path, except Adzuna and Himalayas rows (spec F6).
- [ ] Until PR 8, HN comments are matched by code only.
- **Tests:** hidden and look-alike text is cleaned and flagged; nothing reaches `jobs` without approval; the Himalayas apply link survives approval unchanged; credits show; an Adzuna row never creates a board; the nightly caps.
- **Verify:** Rust and web checks; a live night, counts only.

## PR 7: job-alert emails, read by the local model

**Reader:** the model reads **all four senders** (LinkedIn, Indeed, Wellfound and Remotive). This PR adds **no code parser** for any layout. Code does the sender check, text reduction, link list, job id and dedupe (`spec.md`, Alert mail). A per-sender fast path is a later PR, under the conditions there.

- [ ] `--alert-mail-check [--db <id>]` first, over the four services' domains only (Remotive included): per `From` address, counts, authentication results, link host names, query parameter names, job-id matches and text sizes. It prints a `From` address only when 3 or more messages share it. A test feeds it invented mail and fails if a recipient, display name, subject, body, link value, one-off `From` address or other service's address is printed. After an owner-approved deploy, run it. **The owner confirms which addresses are the alert streams.** Then set them, the expected domains, link hosts and job-id patterns as constants in code (the PII search's one named exception). **Never open, save or copy real mail.** If a sender has no Google authentication result, or the topmost one isn't in the expected form, **stop and ask**.
- [ ] `discovery/sources/alert_mail.rs`: the sender query since the cursor, then for those messages only: Gmail's size estimate first, and a message over the cap is never downloaded; `format=raw`; the byte cap again on the decoded message; a message that declares an attachment is skipped; only then `mail-parser`, for headers, MIME and charsets. Attachments are never decoded or read. Skipped messages are counted by reason. The cap is set from the host check's size counts (starting at 1 MiB). Then the sender rules.
- [ ] `discovery/mail_input.rs`: HTML to text with the existing `scanner/html.rs` (`html5gum`), the removals, the footer cut, the link list, link trimming, splitting into at most 3 calls, then **EVO-8's guard**.
- [ ] `AiTask::DiscoveryRead`: `crates/api/prompts/discovery-read/v1.md` and `schema.json`; quote and link-number checks in `ai/tasks.rs`; the entry in 10c's routing table; `BENCH_TASKS`, labels, metrics. The task is not cacheable. A failed mail read records a reason code, never error text from the reply. PR 10a reuses the task for web pages.
- [ ] Suggestions only: dedupe by `<sender>:<job id>`, the target filter, no description.
- [ ] **Amend `docs/trust.md`** (the wording in `spec.md`, Docs impact) and add the Limited Use statement to `README.md` and beside the Google connection in Settings. For the web line, start with `npx -y modern-web-guidance@latest search "<task>"`.
- [ ] Fixtures and bench cases: **invented** mail only, one per sender, written without a real one to copy.
- **Tests:** spec acceptance 13, every point. Also: a forged `Authentication-Results` below Google's, and one above it from another server id; a lookalike domain and subdomain; another address on an allowed domain; hidden and instruction-shaped text in a job title; two jobs claiming one link; a link on a foreign host left out; the same job in two emails with different tracking parameters gives one suggestion; the no-id fallback key; a job saved without a description; model down leaves the cursor; a reply that stays invalid moves it and is counted; text past the third call is cut; the read cap; existing sync tests unchanged.
- **Verify:** Rust and web checks; the offline bench in `cargo test`. No new OAuth scope. On the host: one night, then the owner reviews the suggestions in the app and checks that trimmed links open. Only counts and bench numbers go on the PR, which ends with `### Modern Web Guidance`.

## PR 8: classify and plan tasks, social sources and bench

- [ ] `AiTask::DiscoveryClassify` and `DiscoveryPlan`: `crates/api/prompts/discovery-{classify,plan}/v1.md` and `schema.json`; checks in `ai/tasks.rs`; entries in 10c's routing table.
- [ ] HN uses classify. Bluesky and Mastodon are **decided after the HN counts** (D): no code, setting or test for them in this PR.
- [ ] Planner input builder (the spec's allowed fields only; no job that came from alert mail) and query builder.
- [ ] `bench/golden-synthetic/` cases with injections and `forbidden_text`; `BENCH_TASKS`, `bench/golden.rs` labels, metrics.
- **Tests:** text marked `ai-input=no` never reaches a call; a quote that isn't in the text drops the hit; every out-of-shape query is refused; the planner input holds no pay, profile or home field and no mail-derived job; model queries stay pending; classify cap and deadline; mock provider only in CI.
- **Verify:** Rust checks; the offline bench in `cargo test`. Host bench run: numbers and case ids only.

## PR 9: gateway and SearXNG

- [ ] `discovery/gateway.rs` and `--discovery-gateway`: a CONNECT and HTTP forward proxy using `is_public` on the addresses it dials, ports 80 and 443, and the two fixed relays on the gate-network address.
- [ ] `docker-compose.yml`: `searxng` and `discovery-gateway`, the `gate` and internal `search` networks, limits and hardening. `deploy/searxng/settings.yml` (JSON on, limiter off, short engine list, outgoing proxy, no secret in the file). Both images in Trivy, pinned by digest.
- [ ] The fixed-address client and `discovery/sources/searxng.rs`: seed and approved queries; results routed; non-ATS pages wait for PR 10a as hits.
- [ ] `scripts/discovery-isolation-check.sh` (spec acceptance 6).
- **Tests:** the gateway refuses the EVO-7 blocked-address list, names with one private address, other ports and the relay from the wrong side; a client that sends a data-derived URL to the fixed client doesn't compile or is refused; SearXNG fixtures (including 403 and an engine CAPTCHA reply).
- **Verify:** Rust checks; `docker compose config`. **Owner-approved deploy**, database backup first, the isolation script, memory peaks. Stop if any target is reachable.
- **Review with the owner:** the engine list.

## PR 10a: web pages, without a browser

- [ ] Page path: guarded GET, then ld+json (`scanner/jsonld.rs`), then the page's plain text.
- [ ] Web pages use PR 7's `discovery-read` task: a page input builder, a new prompt version only if the bench needs one, and web-page bench cases.
- [ ] **Count the pages with no usable text.** That count decides 10b.
- **Tests:** an invented link number is refused; unquoted values dropped; injected page cases; text marked `ai-input=no` reaches no call; robots refusal means no read; caps; the count.
- **Verify:** Rust checks; the offline bench. On the host, one night: counts only on the PR.

## PR 10b: Lightpanda, only if 10a's counts justify it

- [ ] Compose: `lightpanda` on the internal `render` network with the spec's flags, limits, digest pin, telemetry off; Trivy. Shared with EVO-17.
- [ ] `discovery/render.rs`: a small CDP client over `tokio-tungstenite` (new context, navigate, wait with a timeout, read the DOM, close). Rendered HTML goes through `html5gum`, then the guard.
- [ ] Page path: render only when the plain page has no usable text.
- **Tests:** a canned CDP server for success, timeout, crash and an oversized page; robots refusal means no render; caps.
- **Verify:** Rust checks; the offline bench; a loopback fixture run against the real image on the host (not in CI unless EVO-17 adds it). Rerun the isolation script. One full night: duration, memory peaks, swap, and an interactive AI call during the run.

## Close-out

- [ ] A week of nights: counts per source (rows, new, suggested, approved) and model minutes, numbers only. The owner drops weak sources.
- [ ] `project-verify-archive`: every acceptance criterion, docs, `project/evolution.md`, `project/STATE.md`.

## Rollback

`DISCOVERY_ENABLED=false` stops every run. `docker compose -p career-os stop searxng lightpanda discovery-gateway` removes the new services; the app doesn't depend on them. Tables and the new column are additive. Turning off `job_alert_email` stops all alert-mail reads; nothing of a mail body is stored to delete. Approved jobs and boards are ordinary rows, and `discovered_via` finds them, for example to delete Adzuna data if its terms require it.

## Execution Notes / Deviations

**PR 1a**

- **Split** (owner, 2026-11-30): PR 1 became 1a (fetch rules) and 1b (settings). Hand-written, 1a alone was 737 lines against 600 for all of PR 1.
- **Library** (owner, 2026-11-30): `robotxt` replaces the hand-written parser and the spec's "no new crate". It has one maintainer, which misses part of rule 6. Accepted because the alternative, `texting_robots`, has had no release since 2023 and brings old crates. So it is pinned with `=`, and a table test fixes the behaviour we rely on. It forbids unsafe code. Its published source matched its public repository on 2026-11-30, although that repository was created after the release and does not hold the release's recorded commit, and the repository link on crates.io returns 404.
- **Parser behaviour:** `Crawl-delay` takes the smallest value of the groups that apply; a `Crawl-delay` line ends a list of user agents; a group must name our product without a version; a negative or too large delay is ignored; common misspellings of directives are accepted.
- **Stricter than "4xx allows, 5xx disallows":** 429, too many redirects, an unreachable host and a file over 500 KiB all refuse the host.
- **Added limits:** one `Crawl-delay` waits at most a day. A 429 or 503 closes the host for the run, requests already waiting included. The longer back-off needs stored state (PR 3).
- **Deny list:** LinkedIn, Indeed, Wellfound and Telegram match as a whole host label, so every country domain and subdomain is covered. Their short domains are listed.
- **Content-Signal:** a refusing line above the first group applies to everyone. Otherwise it follows the parser's own grouping.
- **Nothing calls the module yet.**
- **Simplification pass** before review: one small cleanup.
- **Filter direction** (owner, 2026-11-30): role families on titles and a level and years gate, both set in the targets file.

**PR 1b**

- **Scope:** the title and level filter moved here from PR 2, with its share of the budget.
- **Size:** 815 lines against 710. Settings, config and wiring are 552 against 450; the filter is 263. The first version was 879: the simplification pass removed the Mastodon and Bluesky settings (D).
- **Level shape:** words (`excluded_levels`) plus a number (`max_level`), in place of a list of numerals.
- **Not in the estimate:** errors from inside the block are rewritten. The parser's own errors quote the bad value, and `redact` holds names and phone numbers.
- **A bad `DISCOVERY_*` value** keeps discovery off with a warning. It doesn't stop the app.
- **Restoring an older version** of the rules restores it exactly, so a version saved without the block has none.
- **Not in the default levels:** "head of", VP and chief titles. The targets file can add them.
- **Remotive** joins the deny list because of its terms.
