# ai-discovery — Fetched posting text & discovery hits

Re-baselined in Phase 2 slice A (`project/PLAN.md`), 2026-12-08, against `origin/main` at `e238512`. This file describes what the code does now, not the old plan.

## Why

The nightly discovery run should find jobs, not just count boards. Today it stores no text and creates no suggestion. The next step is to store API and Hacker News hits behind the Rust posting guard, so that only the owner's approval turns a hit into a job.

## Where the code is (checked 2026-12-08)

- **The posting guard exists.** `crates/api/src/scanner/posting_guard.rs` (`guard_posting`) is a Rust port of the old Node guard. It is already used by the scanner (`scanner/pipeline.rs` `sanitize_posting_with_guard`, `scanner/detail.rs`) and by `routes/jobs.rs` and `routes/descriptions.rs`. The old note that said the guard was still to come is out of date. See `docs/trust.md` §5.
- **Discovery does not call the guard yet.** Nothing under `crates/api/src/discovery/` imports `posting_guard`, and no discovery code stores fetched posting text.
- **Nightly run** (`discovery/runner.rs`): makes requests only when `discovery.sources.ats_index` is on. It then calls the Common Crawl ATS index (`ats_index.rs`) and the board probe (`probe.rs`) and stores counts only. No suggestion row is ever created.
- **API clients** (`discovery/sources/`: Adzuna, Arbeitnow, Himalayas, HN) run only from `--discovery-dry-run` (`dry_run.rs`), which saves nothing.
- **Storage:** `discovery/store.rs` has the tables and a `discovery_hits` schema. The only writes to `discovery_hits` are in the store's own tests (`store/tests.rs`). Expiry and deletion run nightly.
- **Queue:** `routes/discovery.rs` serves `GET /api/discovery` and approve/reject. The only suggestions reaching it come from tests.
- **Not built:** the mail path (PR 7), SearXNG, the browser, the model tasks (`AiTask::DiscoveryClassify`, `DiscoveryPlan`), and the `discovery-read` prompt.

So **PR 6 is the real gap**: the API and HN sources have clients but no path into storage or suggestions.

## Done when

PR 6 (from `project/PLAN.md` Phase 2 slice B and the ADR-008 plan; slice B is the nightly-run slice):

- [ ] Nightly run stores API and HN hits. Each hit's text goes through `scanner::posting_guard::guard_posting` before it is stored. Flagged text is kept with its flags, never deleted.
- [ ] Hits, filter, dedupe and routing for the sources in PRs 2 and 2b. A known ATS URL goes to the probe path. Adzuna and Himalayas rows never create a board (spec F6).
- [ ] Job suggestions are created with a counts-only `discovery_runs` row. The owner's approve or reject is the only way to `jobs` or `sources`. A second decision returns `409 SUGGESTION_CLOSED`.
- [ ] Only the sources the owner turned on get job suggestions. The ATS index stays off by default.
- [ ] Tests cover untrusted-text isolation: hidden or look-alike text is cleaned and flagged; nothing reaches `jobs` without approval; nightly caps hold (30 jobs, 10 boards, 5 queries a night).
- [ ] `check.md` written in this folder with `pass` or the real failure.

Out of scope here: PR 7 (alert mail), the LLM tasks, and the live night (slice C, needs owner approval).

## Verify

```bash
cargo test --locked -p career-os-api discovery
cargo fmt --all --check
cargo clippy --all-targets --all-features -- -D warnings
```

The first line is the queue's `verify`. The other two come from `CONTEXT.md` and are the slice's required checks.
