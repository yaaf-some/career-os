# EVO-18 plan: small PRs

**Status:** Approved (owner, 2026-11-30). The 13 decisions are in `spec.md`, Owner decisions. **One PR at a time: work stops after each one for the owner's review.** In progress: PR 1a. The [lean re-plan](#lean-re-plan-2026-11-30) below holds proposals. Until the owner accepts one, the approved line next to it stands.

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
| 1b | Settings, run config, title-filter settings, roadmap note | 1a |
| 2 | API sources, dry run | 1b |
| 3 | Storage, nightly runner, queue API | 1b |
| 4 | ATS index and board probe | 3 |
| 5 | Web: Discovered queue | 3 |
| 6 | Job suggestions from API sources and HN | 2, 5, **EVO-8 guard** |
| 7 | Job-alert emails, read by the local model | 6, **EVO-10c** |
| 8 | Classify and plan tasks, bench (Bluesky and Mastodon: see proposal D) | 6, **EVO-10c** |
| 9 | Gateway and SearXNG | 8 |
| 10a | Web pages: guarded GET, ld+json, model read (proposal E) | 9, 7 |
| 10b | Lightpanda (proposal E) | 10a's counts, with EVO-17 |

## Lean re-plan (2026-11-30)

The owner asked for a lean pass, and why the plan is so many lines.

### Estimate per PR

Lines are module plus tests, without fixtures, lock files and docs. "Same scope, hand-written" is what I now expect the **approved** scope to cost with no new library. **Only PR 1a is measured.** It is 656 lines, and the original plan gave all of PR 1 600. With 1b, PR 1 comes to about 1,100, 1.8 times. For the other PRs I assumed about 1.5 times. The savings for PRs 7 and 9 are estimates too.

| PR | Original | Same scope, hand-written | Lean | What changes it |
|---|---|---|---|---|
| 1a | 600 (all of PR 1) | 1,100 (all of PR 1) | 656, measured | `robotxt` −80, measured |
| 1b | | | 450 | includes the new filter settings, +100 |
| 2 | 900 | 1,350 | 1,050 | Remotive −150 and Adzuna −300 (B, C); level and years rules with drop counts +150 |
| 3 | 900 | 1,350 | 1,350 | — |
| 4 | 600 | 900 | 900 | — |
| 5 | 600 | 850 | 850 | — |
| 6 | 700 | 1,050 | 950 | Adzuna's and Remotive's link and credit rules leave with them, −100 |
| 7 | 900 | 1,500 | 1,250 | `mail-parser` −250 |
| 8 | 900 | 1,350 | 900 | Bluesky and Mastodon −450 (D) |
| 9 | 800 | 1,150 | 750 | Smokescreen and socat replace `gateway.rs`, −400 (A) |
| 10a | 700 (all of PR 10) | 1,050 (all of PR 10) | 400 | split (E) |
| 10b | | | 0 now; 650 if built | gated (E) |
| **Total** | **7,600** | **11,650** | **about 9,500** | about 11,150 if everything deferred is built later |

- **Libraries save about 730 lines.** Deferrals move about 1,650 out. The owner's new title-filter rules add about 250.
- **Checkpoint:** after PR 6, about 6,200 lines, the app finds boards and API jobs every night. Run numbers can then decide whether 7–10 are worth building.
- Once the owner accepts this table, **the lean column is each PR's line budget.** If any of A–F is refused, add its lines back.
- **No merges.** 1b with 2 is the one natural pair (the settings would ship with the filter that reads them). Together they are about 1,500 lines, twice the size the owner asked to split.

### Why so many lines

- **Tests are about 40%.** In PR 1a's `policy.rs` (596 lines): 252 tests, 272 code, 72 comments and blanks.
- **Most code is our own rules**, which no library supplies. Outside the tests, the same file is the deny list (17 lines), our reading of robots results and `Content-Signal` (79), spacing, caps and back-off (86), the fetcher that checks every redirect hop (109), and 53 lines of imports, constants and helpers.
- So the robots library saved little: hand-written, PR 1a was 737 lines.
- The rest of the plan is much the same: security checks, filters, dedupe, a queue and its page, and per-source error handling.
- The original estimates were too low.

### Libraries and images

Sizes are new `Cargo.lock` entries against this repo's lock file, or the compressed arm64 image.

| Use | PR | Replaces, lines saved | Licence | Size | Upkeep |
|---|---|---|---|---|---|
| `robotxt` =0.7.0, parser only | 1a | our robots parser, about 80 (measured) | MIT | 2 crates | released 2026-10-21; **one maintainer** |
| Smokescreen v1.0.1 image (A) | 9 | the proxy in `gateway.rs`; about 400 with socat | MIT | 6.0 MB | Stripe; released 2026-11-25; 65 contributors |
| `alpine/socat` 1.8.1.3 image (A) | 9 | the two relays | socat GPL-2.0-only; image recipe repo GPL-3.0 | 7.5 MB | from the community `alpine-docker` organisation, not the Alpine Linux project; built from `alpine:latest` with an upgrade step; tag rebuilt 2026-11-28; its old recipe repo is archived |
| `mail-parser` 1.0.3 | 7 | headers, MIME and charset decoding, about 250 | Apache-2.0 or MIT | 4 crates | released 2026-11-29, so check again at PR 7; 21 contributors, mostly one author; needs Rust 1.98 |
| `tokio-tungstenite` 0.30.0 | 10b | nothing new: the spec already names it. The CDP calls stay ours | MIT | 4 crates | 60 contributors, widely used |
| existing `scanner/html.rs` (`html5gum`) | 7, 10a | a second HTML-to-text path | already in use | 0 | — |

`cargo audit` runs in CI for each crate once it is added. Each new image joins the Trivy gate in its PR.

**Rejected:** `texting_robots` (last release 2023-03-29, one maintainer, 7 crates including old versions); `chromiumoxide` (31 crates, among them a second `reqwest`) and `headless_chrome` (41); `html2text` (16 crates, and we have `html.rs`); tinyproxy (it filters client addresses and requested names, not the address a name resolves to); Squid (it can filter that address, but it is 69 MB, we would still write the ranges, and I did not verify that it dials the address it checked); a cron or rate-limit crate (one daily start time, and our pacing rules are our own).

### Proposals that change an approved decision (owner OK needed)

| | Proposal | Changes | What it costs |
|---|---|---|---|
| A | PR 9 uses the **Smokescreen** image as the forward proxy and **socat** for the two relays, instead of our own `discovery-gateway` binary. From its source, Smokescreen dials the exact address it checked, and by default denies private, CGNAT and other non-public addresses. Verify both on the host. | spec Network isolation, T1, memory table, AC6 | **No ports 80/443 limit.** Its rules can't express "only these ports". **The gateway's tests leave CI:** only the isolation script on the host proves the address checks. A name with both public and private addresses **connects to the public one**; our client refuses the whole name. Two more images to pin and scan. With no ACL file, any public host passes; it may also need `allow_missing_role` set (confirm at build). |
| B | **Defer Remotive.** | decision 5 | The dry run can't judge it. Its public feed listed 16 jobs in all. Keeping it adds about 150 lines. |
| C | **Defer Adzuna.** | decision 4 | The dry run can't judge it, and it may cover places the other sources don't. It also waits for a key and the owner's reading of its terms. Keeping it adds about 400 lines in PRs 2 and 6. |
| D | **Decide Bluesky and Mastodon after the HN counts.** The classify task stays in PR 8 for HN. | decision 8, PR 8 | No social posts beyond HN until then. HN is only a rough guide to them. |
| E | **Split PR 10.** 10a reads pages with the guarded GET, ld+json and the model, and counts pages with no usable text. Build 10b (Lightpanda) only if that count is large, or when EVO-17 adds Lightpanda. | spec Design and Network isolation, PR 10 | Pages that need JavaScript are missed until 10b. The counts show how many. |
| F | PR 7 uses `mail-parser`, so the fetch is Gmail **`format=raw`** instead of `format=full`. | spec Alert mail, step 1 | Same messages and scope, but the **whole message arrives raw**, all headers and attachments included, and our process parses it. The reduction before the model is unchanged. |

Also to confirm: the default `years_tolerance` of 1 (PR 1b).

## PR 1a: fetch rules (no new requests in production)

- [x] `discovery/policy.rs`: `robots.txt` (RFC 9309) through `robotxt`, with our own reading of `Content-Signal` and a per-run cache; per-host spacing, `Crawl-delay` and nightly caps; back-off on 429 or 503; the deny list; the honest user agent.
- [x] `scanner/http.rs`: an opt-in "follow up to 3 redirects" call that reruns the address check and a caller's check on every hop. `get` doesn't change.
- **Tests:** robots groups, longest match, `*` and `$`, 4xx against 5xx, a size cap; `Content-Signal: ai-input=no` marks a page's text as closed to the model (the PRs that read pages test that no call carries it); spacing and caps with paused time; a redirect to a private address, http or a denied host is refused, and so is a fourth hop.
- **Verify:** Rust checks; existing scanner tests unchanged.

## PR 1b: settings (no new requests in production)

- [ ] `project/evolution.md`: record the 2026-11-30 decisions (Telegram dropped, Lever's index gap, Comeet deferred, the local model reads alert mail), the library choices and the filter direction below.
- [ ] `profile/mod.rs`: the `discovery:` block on `TargetingConfig`, `redact` included; every source defaults to off; validation in `profile/rules.rs`, whose errors never repeat a `redact` value. No Telegram setting.
- [ ] `discovery.filter` (owner direction, 2026-11-30). No job-title list is in code.
  - `role_families`: a broad list, matched on titles. Empty means `roles.primary` and `roles.secondary`.
  - `excluded_levels`: by default senior, staff, principal, lead, manager, director, and III and above. Junior, associate, entry-level, graduate, I and II stay in.
  - `years_tolerance` (default 1): a posting whose **stated** required years exceed `candidate.years_of_experience` plus this is dropped.
  - Exclusions from `scanner_filters` apply too. The live scan's use of them doesn't change.
- [ ] `routes/rules.rs`: saving targeting rules without a `discovery:` block keeps the current one. App rules replace the whole file (ADR-004). Once they exist, an edit to `targeting.yml` does nothing until it is imported, and an import replaces all targeting rules; the docs say so.
- [ ] `config.rs`, `.env.example`: `DISCOVERY_ENABLED=false`, `DISCOVERY_START_UTC`, `DISCOVERY_WINDOW_MINUTES=120`; a bad value is reported as a config error.
- **Tests:** a file with no block, a full block and a `telegram` source; each validation error; saving targeting rules in the app keeps `discovery:`, and a save that carries one replaces it; the env values.
- **Verify:** Rust checks; OpenAPI export.

## PR 2: API sources and a dry run (saves nothing)

- [ ] `discovery/sources/{arbeitnow,himalayas,adzuna,hn,remotive}.rs`, each returning one `RawHit` type, with its credit and apply-link rule.
- [ ] The deterministic target filter (role families on titles, level, stated required years, exclusions, location), shared with later PRs. It uses PR 1b's settings. Each dropped hit counts under **one** rule, the first in a fixed order that drops it, so a total can be explained. Only counts are kept, for EVO-11 and EVO-19 to reuse. EVO-11's other gates (work authorization, dealbreakers, the daily cap) are not built here.
- **Proposed (owner OK needed), B and C:** PR 2 builds `arbeitnow`, `himalayas` and `hn` only. The approved list above, and Adzuna's tests below, stand until then.
- [ ] `--discovery-dry-run [--db <id>] [--source <name>]`: **counts only** per source (rows, matching, known ATS). It writes nothing.
- **Tests for the filter:** each rule and each kept level (junior, associate, entry-level, graduate, I, II); a title with no level stays; a posting with no stated years stays; the counts add up.
- **Tests per source:** good, empty, changed shape, 429, 401 or 403; paging stops at its cap; Adzuna keys never appear in errors or logs; HN reads only new comment ids.
- **Verify:** Rust checks. After an owner-approved deploy, one dry run. Only counts go on the PR. **The owner decides which sources stay.**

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

**Reader:** the model reads **all three senders**. This PR adds **no code parser** for any layout. Code does the sender check, text reduction, link list, job id and dedupe (`spec.md`, Alert mail). A per-sender fast path is a later PR, under the conditions there.

- [ ] `--alert-mail-check [--db <id>]` first, over the three services' domains only: per `From` address, counts, authentication results, link host names, query parameter names, job-id matches and text sizes. It prints a `From` address only when 3 or more messages share it. A test feeds it invented mail and fails if a recipient, display name, subject, body, link value, one-off `From` address or other service's address is printed. After an owner-approved deploy, run it. **The owner confirms which addresses are the alert streams.** Then set them, the expected domains, link hosts and job-id patterns as constants in code (the PII search's one named exception). **Never open, save or copy real mail.** If a sender has no Google authentication result, or the topmost one isn't in the expected form, **stop and ask**.
- [ ] `discovery/sources/alert_mail.rs`: the sender query since the cursor, `format=full` only for those messages, the sender rules, MIME decoding.
- **Proposed (owner OK needed), F:** use `mail-parser` for headers, MIME and charsets. It reads whole messages, so the fetch becomes Gmail `format=raw` in place of the approved `format=full`: the same messages and scope. The line above stands until then.
- [ ] `discovery/mail_input.rs`: HTML to text with the existing `scanner/html.rs` (`html5gum`), the removals, the footer cut, the link list, link trimming, splitting into at most 3 calls, then **EVO-8's guard**.
- [ ] `AiTask::DiscoveryRead`: `crates/api/prompts/discovery-read/v1.md` and `schema.json`; quote and link-number checks in `ai/tasks.rs`; the entry in 10c's routing table; `BENCH_TASKS`, labels, metrics. The task is not cacheable. A failed mail read records a reason code, never error text from the reply. PR 10 reuses the task for web pages.
- [ ] Suggestions only: dedupe by `<sender>:<job id>`, the target filter, no description.
- [ ] **Amend `docs/trust.md`** (the wording in `spec.md`, Docs impact) and add the Limited Use statement to `README.md` and beside the Google connection in Settings. For the web line, start with `npx -y modern-web-guidance@latest search "<task>"`.
- [ ] Fixtures and bench cases: **invented** mail only, one per sender, written without a real one to copy.
- **Tests:** spec acceptance 13, every point. Also: a forged `Authentication-Results` below Google's, and one above it from another server id; a lookalike domain and subdomain; another address on an allowed domain; hidden and instruction-shaped text in a job title; two jobs claiming one link; a link on a foreign host left out; the same job in two emails with different tracking parameters gives one suggestion; the no-id fallback key; a job saved without a description; model down leaves the cursor; a reply that stays invalid moves it and is counted; text past the third call is cut; the read cap; existing sync tests unchanged.
- **Verify:** Rust and web checks; the offline bench in `cargo test`. No new OAuth scope. On the host: one night, then the owner reviews the suggestions in the app and checks that trimmed links open. Only counts and bench numbers go on the PR, which ends with `### Modern Web Guidance`.

## PR 8: classify and plan tasks, social sources and bench

- [ ] `AiTask::DiscoveryClassify` and `DiscoveryPlan`: `crates/api/prompts/discovery-{classify,plan}/v1.md` and `schema.json`; checks in `ai/tasks.rs`; entries in 10c's routing table.
- [ ] `discovery/sources/{bluesky,mastodon}.rs`. HN uses classify too.
- **Proposed (owner OK needed), D:** PR 8 uses classify for HN only; Bluesky and Mastodon wait for the HN counts. The line above, and their tests below, stand until then.
- [ ] Planner input builder (the spec's allowed fields only; no job that came from alert mail) and query builder.
- [ ] `bench/golden-synthetic/` cases with injections and `forbidden_text`; `BENCH_TASKS`, `bench/golden.rs` labels, metrics.
- **Tests:** text marked `ai-input=no` never reaches a call; a quote that isn't in the text drops the hit; every out-of-shape query is refused; the planner input holds no pay, profile or home field and no mail-derived job; model queries stay pending; Bluesky 401 or 403 and Mastodon 401 turn the source off; classify cap and deadline; mock provider only in CI.
- **Verify:** Rust checks; the offline bench in `cargo test`. Host bench run: numbers and case ids only.

## PR 9: gateway and SearXNG

- [ ] `discovery/gateway.rs` and `--discovery-gateway`: a CONNECT and HTTP forward proxy using `is_public` on the addresses it dials, ports 80 and 443, and the two fixed relays on the gate-network address.
- **Proposed (owner OK needed), A:** replace the line above with the Smokescreen and socat images, pinned by digest, with no code of ours in the gateway. The gateway tests below then run against the real images on the host, and the isolation script covers the blocked-address list. It must prove that the relays are unreachable from the internal networks.
- [ ] `docker-compose.yml`: `searxng` and `discovery-gateway`, the `gate` and internal `search` networks, limits and hardening. `deploy/searxng/settings.yml` (JSON on, limiter off, short engine list, outgoing proxy, no secret in the file). Both images in Trivy, pinned by digest.
- [ ] The fixed-address client and `discovery/sources/searxng.rs`: seed and approved queries; results routed; non-ATS pages wait for PR 10 as hits.
- [ ] `scripts/discovery-isolation-check.sh` (spec acceptance 6).
- **Tests:** the gateway refuses the EVO-7 blocked-address list, names with one private address, other ports and the relay from the wrong side; a client that sends a data-derived URL to the fixed client doesn't compile or is refused; SearXNG fixtures (including 403 and an engine CAPTCHA reply).
- **Verify:** Rust checks; `docker compose config`. **Owner-approved deploy**, database backup first, the isolation script, memory peaks. Stop if any target is reachable.
- **Review with the owner:** the engine list.

## PR 10: Lightpanda and web pages

**Proposed (owner OK needed), E:** 10a is the page path, the web-page read task and their tests, with no render; it counts pages with no usable text. 10b is the compose service, `render.rs` and the CDP tests. The approved single PR below stands until then.

- [ ] Compose: `lightpanda` on the internal `render` network with the spec's flags, limits, digest pin, telemetry off; Trivy. Shared with EVO-17.
- [ ] `discovery/render.rs`: a small CDP client over `tokio-tungstenite` (new context, navigate, wait with a timeout, read the DOM, close). Rendered HTML goes through `html5gum`, then the guard.
- [ ] Page path: guarded GET, then ld+json (`scanner/jsonld.rs`), then render only if the page has no usable text.
- [ ] Web pages use PR 7's `discovery-read` task: a page input builder, a new prompt version only if the bench needs one, and web-page bench cases.
- **Tests:** a canned CDP server for success, timeout, crash and an oversized page; an invented link number is refused; unquoted values dropped; injected page cases; robots refusal means no render; caps.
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
- **Filter direction** (owner, 2026-11-30): role families on titles and a level and years gate, both set in the targets file. It is planned in PR 1b (settings) and PR 2 (filter).
