# EVO-11 plan

**Spec:** [spec.md](spec.md). **Status:** Proposed. No code before approval.

Seven small PRs, in order. Line counts are estimates with tests (AGENTS.md rule 6): report a large overrun, and stop to ask past twice the figure.

| PR | What | Estimate | Needs |
|---|---|---|---|
| 1 | Shared classifiers, role families, `fit` settings | 800 | approval |
| 2 | Facts v2, support checks, storage | 1,300 | 1, #69 merged |
| 3 | Fit engine: gates and rubric | 1,300 | 1, 2 |
| 4 | Bench: agreement and stability | 700 | 3 |
| 5 | Shadow pipeline, backfill, picks, source counts | 1,300 | 3 |
| 6 | Readers and web UI | 1,500 | 5. Switching on also needs 4's numbers |
| 7 | Cleanup after the switch | 300 (mostly deletions) | owner has switched on |

**Checks for each PR** (report exact output):

- Rust: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (touch `crates/` sources first in a worktree that shares a target folder)
- Web, when touched: `cd web && npm run typecheck && npm test && npm run build`
- Compose, when touched: `docker compose config -q`
- PII scan of changed **and untracked** files before each commit

**Shared with other open work:** take the next free migration number at merge time (EVO-18 also adds migrations). Rebase PR 2 and PR 4 on #69. `jobs.discovered_via` comes from EVO-18; until then source counts use `source_id` and `source_type`.

## PR 1: shared classifiers, role families, settings

No scoring behaviour changes. Discovery can only keep more titles.

- [ ] 1.1 New `crates/api/src/targets/classify.rs`: move `words`, phrase matching, `lowest_level` and place matching out of `discovery/filter.rs`. Add `family_of(title)` and `level_of(title)`. `TargetFilter` calls them. `years.rs` stays and is reused as it is.
- [ ] 1.2 New `crates/api/src/fit/settings.rs`: `role_families` and `fit` types with the spec's defaults. Add both to `TargetingConfig` (`profile/mod.rs`), read quietly like `discovery::settings::read_quietly`.
- [ ] 1.3 `profile/rules.rs`: validation (weights total 100; unique rule and family ids; known signal names; ranges; list limits; `build_at` and time zone format). Errors name settings, never values.
- [ ] 1.4 Discovery families = union of taxonomy titles and `discovery.filter.role_families`; else target roles.
- [ ] 1.5 Tests: the existing `filter.rs` tests pass; union and fallback cases; app-rule save and YAML import keep both blocks; the blocks reach no prompt, digest or scanner config (extend `nothing_in_the_block_reaches_...`).
- [ ] 1.6 `web/src/features/settings/rules/`: the form keeps blocks it doesn't edit (types and a test). OpenAPI types regenerated.

## PR 2: facts v2 and storage

- [ ] 2.1 `crates/api/prompts/jd-extract/v2.md` and `schema.v2.json` (`reasoning` first, all fields required). Allow a schema per prompt version in `ai/prompts.rs`. Add an optional `seed` to the front matter and to `Options` in `ai/local.rs`.
- [ ] 2.2 `ai/tasks.rs`: `ExtractedJobFacts` v2 and `FACTS_SCHEMA_VERSION = 2`. Move extraction types to `ai/extract.rs` if that keeps `tasks.rs` readable.
- [ ] 2.3 `ai/support.rs`: the per-field support checks after the quote check, reusing `ai/claims.rs` and `ai/quotes.rs`.
- [ ] 2.4 `ai/posting.rs`: a per-task cap (12,000 for `jd-extract`); report `truncated`. Other tasks keep 6,000.
- [ ] 2.5 Migration: `job_facts`, `fit_configs`, `job_fit`, `daily_picks`, the four `jobs` columns and `job_events.fit_id`, with indexes. **`ALTER TABLE … ADD` and new tables only.**
- [ ] 2.6 `fit/store.rs`: `input_hash`, current facts, insert, failure count. `jd-extract` becomes uncacheable.
- [ ] 2.7 `ai/mock.rs` and the bench's field metrics (comp maps to the old `comp_min_usd`/`comp_max_usd` labels).
- [ ] 2.8 Tests: one good and one bad case per support check; an injected posting; number words and `150k`; hash changes only with job fields; migration over a database seeded at the previous version keeps every row.
- [ ] 2.9 Host check, with the owner's go-ahead and no bench running: `cargo test -p career-os-api --test local_smoke -- --ignored`. Reports whether `reasoning` came first, latency, and whether two runs with the seed match.

## PR 3: fit engine

Pure code. Nothing calls it from the app yet.

- [ ] 3.1 `fit/config.rs`: build the canonical config from targets and skills; `config_hash`.
- [ ] 3.2 `fit/gates.rs`: the seven rules in order, flags, matched rules, dealbreaker matching.
- [ ] 3.3 `fit/rubric.rs`: four parts in integer hundredths, reasons, skill aliases and the vocabulary scan, cap.
- [ ] 3.4 `fit/mod.rs`: `assess()` and `ENGINE_VERSION`.
- [ ] 3.5 Invented fixtures in `crates/api/src/fit/fixtures/`: every row of the signed-off rules table; unknown mode; multi-location; no pay, hourly pay and another currency; no skills; empty config.
- [ ] 3.6 Tests: byte-identical output over 100 shuffles; table tests for each formula edge; score within 0..100 and equal to the sum of parts before the cap; a pinned snapshot that fails if results change without a new `ENGINE_VERSION`.
- [ ] 3.7 The ADR, with the next free number.

## PR 4: bench

- [ ] 4.1 `bench/golden.rs`: no change to existing labels. `ai-bench` takes `--fit-config <path>` and `--repeat N`.
- [ ] 4.2 `bench/metrics.rs` and `report.rs`: the section 8 table: replay, verdict and score stability, differing fields, drop confusion counts, primary rules, stretch-cap check, band hits, field accuracy. Reports hold case ids and numbers only.
- [ ] 4.3 Synthetic cases and canned replies for CI, including two different replies for one case so the stability maths is tested.
- [ ] 4.4 Host: draft `DATA_DIR/bench/fit-config.yml`, listing the towns that the in-area onsite and hybrid cases need (never printed or committed); the owner signs it. Check that no other bench is running, then run with `--repeat 5`. The golden folder stays read only (compare checksums before and after).
- [ ] 4.5 PR body: counts only. **Stop for the owner** if a target is missed.

## PR 5: shadow pipeline

- [ ] 5.1 `config.rs`: `FIT_MODE` (`shadow` default, `on`), `FIT_BATCH_SIZE` (25). `.env.example`, `docker-compose.yml`.
- [ ] 5.2 `fit/run.rs`: extract (if needed), assess, store, move the current pointer, one transaction per job. Drop the result if the job changed during the call (as scoring does today). Status rules from spec section 4 apply only when `on`.
- [ ] 5.3 `scheduler.rs`: the hourly run does fit work (batch wait, backfill order). A change of `config_hash` or engine version rescores with no model: on rules save, and checked hourly for file edits. Nightly replay check.
- [ ] 5.4 `routes/fit.rs`: job fit, rescore, reextract, preview, picks, sources; `utoipa` entries. Writes keep `X-CareerOS-Client`.
- [ ] 5.5 `fit/picks.rs` and `fit/quality.rs`. Time zones with `chrono-tz`, pinned, if no current dependency covers them.
- [ ] 5.6 `routes/triage.rs` and `routes/ai.rs`: triage events record `fit_id`.
- [ ] 5.7 Tests: shadow changes no status; owner verdicts and pipeline jobs never move; restore of a drop sticks across rescores; manual jobs; no description; three failures; model down leaves jobs waiting; picks cap, boundary (including a DST day) and fill-only; source counts; replay finds a planted mismatch.

## PR 6: readers and web UI

With `FIT_MODE=shadow` the app looks and ranks as today.

- [ ] 6.1 One server-side ranking expression (`score`): `fit_score` when `on`, else `tier1_score`. Move every reader to it or to its `fit_*` partner:
  - `routes/jobs.rs`: sort and `min_score`
  - `routes/workspace.rs`: top matches and to-apply
  - `routes/tracker.rs`: its three queries
  - `routes/triage.rs`: restore must not requeue a job that has a result
  - `routes/ai.rs`: `AI_SKIPPED_SQL`, rescore, rescore impact, score pending, score one job
  - `state.rs`: `save_description` requeue; `score_pending_batch`
  - `routes/descriptions.rs`: the backfill requeue and the scored-without-description count
- [ ] 6.2 In `on` mode nothing writes `tier1_*`. A test runs each write path and checks.
- [ ] 6.3 Regenerate fixtures: `UPDATE_FIXTURES=1 cargo test -p career-os-api jobs_fixture`, then API types.
- [ ] 6.4 Run `npx -y modern-web-guidance@latest search "<task>"` and read the matching guides.
- [ ] 6.5 Web: `api/jobs.ts`, `features/job/fit/`, `overview/`, `JobPage.tsx`, `components/FitHorizon.tsx` (parts from the API; or EVO-22's replacement if merged), `features/triage/`, `features/today/`, `features/settings/rules/`, `features/sources/`.
- [ ] 6.6 Tests: parts render from data; unscored, stretch, drop and old-score states; quotes as plain text; `uiContract` and `tokenContrast` pass; `e2e` specs that touch scores updated and run.
- [ ] 6.7 Manual checklist: lists, triage, job Fit and Overview, Today, Sources, Settings → Rules, in light and dark, on desktop and the installed iPhone app, keyboard only on desktop. PR ends with `### Modern Web Guidance`.
- [ ] 6.8 Docs: architecture, glossary, trust, README.

Split into 6a (API) and 6b (web) if the review gets large.

## Deploy and switch (only when the owner says)

1. Back up every database.
2. The owner adds `role_families`, `fit` and the area list to the live targets (app import or file). The area list must name **every town** that counts, not just the metro: anything else onsite or hybrid is dropped. The live profile doesn't hold the signed-off policies yet. None of it goes in git.
3. Deploy in `shadow`, with no bench running. Let the backfill finish. Check: no unexplained extraction failures, `replay_mismatches` 0, and no swap pressure.
4. The owner reads the bench numbers and `GET /api/fit/preview`, and spot-checks dropped jobs. Wrong drops mean a settings change, which rescores at once.
5. Set `FIT_MODE=on` in the live `.env`. Rollback: set it back to `shadow` (see spec section 9).

## PR 7: cleanup

After about a week in `on` without rollback.

- [ ] 7.1 Remove the `job-score` task, prompts, mock, bench metrics for its replies (the `job_score` labels stay: fit agreement reads them), `FIT_MODE`'s shadow branch for ranking, and the old weights editor.
- [ ] 7.2 `tier1_score`, `tier1_json`, `rubric_score` and `scoring_weights` stay readable. A test shows an old job still displays its old score as history.
- [ ] 7.3 If `AI_TASK_MODELS` on the host names `job-score`, startup would refuse it: say so in the deploy note, and remove it from the live `.env` first.
- [ ] 7.4 `project/evolution.md`, `project/STATE.md`, then `project-verify-archive`.
