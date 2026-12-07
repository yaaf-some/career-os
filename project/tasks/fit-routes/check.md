pass

# fit-routes check

Branch `feat/fit-routes` from `main` at 4f6fcf0. CI's commands, run from the repo root.

- `cargo fmt --all --check`: pass (exit 0)
- `cargo clippy --all-targets --all-features -- -D warnings`: pass (exit 0, no warnings)
- `cargo test --locked -p career-os-api fit`: pass (107 tests, 0 failed)
- `cargo test --locked`: pass (all suites, 0 failed; 1 model test ignored, needs Ollama)

## What is covered

`crates/api/src/routes/fit.rs` registers six endpoints, each with a `utoipa` path entry:

- `GET /api/jobs/{id}/fit`: current result, its facts with quotes, and history. Each result carries `stale` (another settings hash or engine version).
- `POST /api/fit/rescore`: rescores stale results from stored facts. No model call.
- `POST /api/fit/reextract` with `{job_id}`: reads the posting again with the model (`jd_extract`, cache off), stores the facts, and rescores the job. Refuses a job with no description (400), returns 404 for a missing job, and 503 when the model is off.
- `GET /api/fit/preview`: drops by primary rule, stretches, passes, and dropped places where `location_outside_area` fired. Counts the current results only.
- `GET /api/fit/picks?day=YYYY-MM-DD`: that day's picks in rank order. `day` is required (400 otherwise).
- `GET /api/fit/sources?days=N` (1 to 365, default 30): per source (`discovered_via`, else `source_id`, else `source_type`) counts of ingested, without description, extraction failures, quote drops, passes, stretches, drops by rule, unscored, median score, picks, saves, skips and applications.

Integration tests (`routes::fit::http_tests`) run over real HTTP against a SQLite file in the scratch dir, with invented postings. They cover:

- the happy path for each endpoint
- shadow and on: `reextract` in both modes returns the mode and leaves `triage_status` unchanged
- rescore of a result made under another config hash, with no extraction and the old row kept
- a dealbreaker drop from the targets file, counted by rule in preview
- picks ranking and bad-day refusal
- the six paths present in the OpenAPI spec

## Not in this change

- **On-mode behaviour.** The engine has no code that applies a verdict to a job status or drops jobs from lists. `mode` is reported in responses; nothing changes status in either mode.
- **Picks are not built on a schedule.** `build_day_picks` has no caller yet. `picks` reads what exists.
- **`picks` has no default day.** Resolving "today" needs a zone. `chrono-tz` is only transitive (via `icalendar`), and adding it means touching `Cargo.toml`, which is outside this task's scope.
- **Preview has no "brought back" count.** It needs the previous status of each job, which isn't stored by the engine.
