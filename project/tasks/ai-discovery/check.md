# check — ai-discovery (slice A: re-baseline)

Result: **pass**

Checked 2026-12-08 on branch `docs/ai-discovery-rebaseline` from `origin/main` `e238512`.

## Commands

| Command | Exit | Result |
|---|---|---|
| `cargo test --locked -p career-os-api discovery` | 0 | 70 passed, 0 failed (lib); 0 failed in the other test targets |
| `cargo fmt --all --check` | 0 | clean |
| `cargo clippy --locked --all-targets --all-features -- -D warnings` | 0 | clean |

Slice A changes docs only, so the Rust checks confirm the tree is unchanged and still green. They do not test the docs.

## What was checked against the code

- `crates/api/src/scanner/posting_guard.rs` exists and is called from `scanner/pipeline.rs`, `scanner/detail.rs`, `routes/jobs.rs` and `routes/descriptions.rs`.
- No file under `crates/api/src/discovery/` imports `posting_guard`.
- `discovery_hits` is written only in `discovery/store/tests.rs`. `store.rs` only deletes from it.
- The nightly run (`discovery/runner.rs`) calls only the ATS index and the board probe, and only when `discovery.sources.ats_index` is on.
- The API clients (Adzuna, Arbeitnow, Himalayas, HN) run only from `--discovery-dry-run`.
- No `scanner/` directory remains at the repo root (the Node scanner is gone).

## Docs changed

- `project/tasks/ai-discovery/TASK.md`: rewritten. The posting guard exists; PR 6 (API and HN hits into storage and suggestions) is the real gap.
- `docs/trust.md` §5: the stale "the scanner cutover changes it" and "Its output has no posting guard" sentences now say the Rust scanner's posting text goes through the guard.

## Left alone on purpose

- `docs/adr/ADR-006-in-process-scanner.md` line 20 still says "until the scanner adds one". It is a decision record, so I did not edit it. It is now stale and needs an owner decision on whether to add a dated note.
- `project/archive/tickets/EVO-18-discovery/*` still says PR 6 is blocked on EVO-8. Archived, not edited.
- `trust.md` §5 "Before any source's text is stored, it will pass the posting guard (planned...)" is still accurate, since discovery does not call the guard yet.

## Hotspots

- none
