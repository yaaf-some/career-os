# EVO-18 plan: small PRs

**Status:** Approved (owner, 2026-11-30). The 13 decisions are in `spec.md`, Owner decisions. **One PR at a time: work stops after each one for the owner's review.**

Defaults: current roles; every source off until its PR is deployed. The owner fills in the targets file's `discovery:` block on the host. Telegram is dropped.

## Rules for every PR

- Branch from `main`, one PR each, `CI Gate` green. No force-push, no auto-merge.
- Checks for each surface touched: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`; web: `npm run typecheck`, `npm test`, `npm run build`.
- Tests use invented data ("Acme", `example.com`) and loopback mock servers, as in `scanner/mod.rs`. No network in CI. No Playwright and no screenshot tests.
- Nothing real in git: no company, location, channel or instance names, no captured replies, no mail.
- Each PR is inert until the owner turns it on, and updates the docs it makes true.
- **Line budget:** module plus tests, without fixtures, lock files and docs. **Stop and ask** before going more than 25% over (the EVO-7 lesson). Do one simplification pass before review.
- Before commit: search new and untracked files for PII.

## Order

```text
1 ─► 2 ─────────────┐
1 ─► 3 ─► 4 ─► 5    ├─► 6 ─┬─► 7 (also 10c) ────────┐
        EVO-8 guard ┘      └─► 8 (also 10c) ─► 9 ──┴─► 10 (with EVO-17)
```

PRs 1–5 save no fetched posting text, so they don't wait for EVO-8. They already deliver new boards, which today's live scan then reads. PRs 7 and 8 also wait for **EVO-10c**, and so do 9 and 10 through them. PRs 8 and 9 don't wait for 7, so a stall on alert mail doesn't hold up search.

| PR | What | Lines | Waits for |
|---|---|---|---|
| 1 | Fetch rules and settings | 600 | — |
| 2 | API sources, dry run | 900 | 1 |
| 3 | Storage, nightly runner, queue API | 900 | 1 |
| 4 | ATS index and board probe | 600 | 3 |
| 5 | Web: Discovered queue | 600 | 3 |
| 6 | Job suggestions from API sources and HN | 700 | 2, 5, **EVO-8 guard** |
| 7 | Job-alert emails, read by the local model | 900 | 6, **EVO-10c** |
| 8 | Classify and plan tasks, Bluesky, Mastodon, bench | 900 | 6, **EVO-10c** |
| 9 | Gateway and SearXNG | 800 | 8 |
| 10 | Lightpanda; read-page for web pages | 700 | 9, 7 |

## PR 1: fetch rules and settings (no new requests in production)

- [ ] `project/evolution.md`: record the 2026-11-30 decisions (Telegram dropped, Lever's index gap, Comeet deferred, the local model reads alert mail).
- [ ] `discovery/policy.rs`: RFC 9309 robots parsing, including `Content-Signal`, and a per-run cache; per-host spacing, `Crawl-delay` and nightly caps; the deny list; the honest user agent.
- [ ] `scanner/http.rs`: an opt-in "follow up to 3 redirects" call that reruns the address check and a caller's check on every hop. `get` doesn't change.
- [ ] `profile/mod.rs`: the `discovery:` block on `TargetingConfig`, `redact` included; every source defaults to off; validation in `profile/rules.rs`. No Telegram setting.
- [ ] `config.rs`, `.env.example`: `DISCOVERY_ENABLED=false`, `DISCOVERY_START_UTC`, `DISCOVERY_WINDOW_MINUTES=120`.
- **Tests:** robots groups, longest match, `*` and `$`, 4xx against 5xx, a size cap; `Content-Signal: ai-input=no` marks a page's text as closed to the model (PRs 8 and 10 test that no call carries it); spacing and caps with paused time; a redirect to a private address, http or a denied host is refused, and so is a fourth hop; saving targeting rules in the app keeps `discovery:`.
- **Verify:** Rust checks; existing scanner tests unchanged.

## PR 2: API sources and a dry run (saves nothing)

- [ ] `discovery/sources/{arbeitnow,himalayas,adzuna,hn,remotive}.rs`, each returning one `RawHit` type, with its credit and apply-link rule.
- [ ] The deterministic target filter (title keywords, excluded seniority, location), shared with later PRs.
- [ ] `--discovery-dry-run [--db <id>] [--source <name>]`: **counts only** per source (rows, matching, known ATS). It writes nothing.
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
- [ ] Hits, filter, dedupe and routing for PR 2's sources. A known ATS URL goes to the probe path, except Adzuna and Himalayas rows (spec F6).
- [ ] Until PR 8, HN comments are matched by code only.
- **Tests:** hidden and look-alike text is cleaned and flagged; nothing reaches `jobs` without approval; the Himalayas apply link survives approval unchanged; credits show; an Adzuna row never creates a board; the nightly caps.
- **Verify:** Rust and web checks; a live night, counts only.

## PR 7: job-alert emails, read by the local model

**Reader:** the model reads **all three senders**. This PR adds **no code parser** for any layout. Code does the sender check, text reduction, link list, job id and dedupe (`spec.md`, Alert mail). A per-sender fast path is a later PR, under the conditions there.

- [ ] `--alert-mail-check [--db <id>]` first, over the three services' domains only: per `From` address, counts, authentication results, link host names, query parameter names, job-id matches and text sizes. It prints a `From` address only when 3 or more messages share it. A test feeds it invented mail and fails if a recipient, display name, subject, body, link value, one-off `From` address or other service's address is printed. After an owner-approved deploy, run it. **The owner confirms which addresses are the alert streams.** Then set them, the expected domains, link hosts and job-id patterns as constants in code (the PII search's one named exception). **Never open, save or copy real mail.** If a sender has no Google authentication result, or the topmost one isn't in the expected form, **stop and ask**.
- [ ] `discovery/sources/alert_mail.rs`: the sender query since the cursor, `format=full` only for those messages, the sender rules, MIME decoding.
- [ ] `discovery/mail_input.rs`: HTML to text with `html5gum`, the removals, the footer cut, the link list, link trimming, splitting into at most 3 calls, then **EVO-8's guard**.
- [ ] `AiTask::DiscoveryRead`: `crates/api/prompts/discovery-read/v1.md` and `schema.json`; quote and link-number checks in `ai/tasks.rs`; the entry in 10c's routing table; `BENCH_TASKS`, labels, metrics. The task is not cacheable. A failed mail read records a reason code, never error text from the reply. PR 10 reuses the task for web pages.
- [ ] Suggestions only: dedupe by `<sender>:<job id>`, the target filter, no description.
- [ ] **Amend `docs/trust.md`** (the wording in `spec.md`, Docs impact) and add the Limited Use statement to `README.md` and beside the Google connection in Settings. For the web line, start with `npx -y modern-web-guidance@latest search "<task>"`.
- [ ] Fixtures and bench cases: **invented** mail only, one per sender, written without a real one to copy.
- **Tests:** spec acceptance 13, every point. Also: a forged `Authentication-Results` below Google's, and one above it from another server id; a lookalike domain and subdomain; another address on an allowed domain; hidden and instruction-shaped text in a job title; two jobs claiming one link; a link on a foreign host left out; the same job in two emails with different tracking parameters gives one suggestion; the no-id fallback key; a job saved without a description; model down leaves the cursor; a reply that stays invalid moves it and is counted; text past the third call is cut; the read cap; existing sync tests unchanged.
- **Verify:** Rust and web checks; the offline bench in `cargo test`. No new OAuth scope. On the host: one night, then the owner reviews the suggestions in the app and checks that trimmed links open. Only counts and bench numbers go on the PR, which ends with `### Modern Web Guidance`.

## PR 8: classify and plan tasks, social sources and bench

- [ ] `AiTask::DiscoveryClassify` and `DiscoveryPlan`: `crates/api/prompts/discovery-{classify,plan}/v1.md` and `schema.json`; checks in `ai/tasks.rs`; entries in 10c's routing table.
- [ ] `discovery/sources/{bluesky,mastodon}.rs`. HN uses classify too.
- [ ] Planner input builder (the spec's allowed fields only; no job that came from alert mail) and query builder.
- [ ] `bench/golden-synthetic/` cases with injections and `forbidden_text`; `BENCH_TASKS`, `bench/golden.rs` labels, metrics.
- **Tests:** text marked `ai-input=no` never reaches a call; a quote that isn't in the text drops the hit; every out-of-shape query is refused; the planner input holds no pay, profile or home field and no mail-derived job; model queries stay pending; Bluesky 401 or 403 and Mastodon 401 turn the source off; classify cap and deadline; mock provider only in CI.
- **Verify:** Rust checks; the offline bench in `cargo test`. Host bench run: numbers and case ids only.

## PR 9: gateway and SearXNG

- [ ] `discovery/gateway.rs` and `--discovery-gateway`: a CONNECT and HTTP forward proxy using `is_public` on the addresses it dials, ports 80 and 443, and the two fixed relays on the gate-network address.
- [ ] `docker-compose.yml`: `searxng` and `discovery-gateway`, the `gate` and internal `search` networks, limits and hardening. `deploy/searxng/settings.yml` (JSON on, limiter off, short engine list, outgoing proxy, no secret in the file). Both images in Trivy, pinned by digest.
- [ ] The fixed-address client and `discovery/sources/searxng.rs`: seed and approved queries; results routed; non-ATS pages wait for PR 10 as hits.
- [ ] `scripts/discovery-isolation-check.sh` (spec acceptance 6).
- **Tests:** the gateway refuses the EVO-7 blocked-address list, names with one private address, other ports and the relay from the wrong side; a client that sends a data-derived URL to the fixed client doesn't compile or is refused; SearXNG fixtures (including 403 and an engine CAPTCHA reply).
- **Verify:** Rust checks; `docker compose config`. **Owner-approved deploy**, database backup first, the isolation script, memory peaks. Stop if any target is reachable.
- **Review with the owner:** the engine list.

## PR 10: Lightpanda and web pages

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
