pass

# fit-bench check

Branch `feat/fit-bench` from `main` (e767d6f).

## Checks

- `cargo fmt --all --check`: clean.
- `cargo clippy --all-targets --all-features -- -D warnings`: clean.
- `cargo test --locked -p career-os-api bench`: 11 passed (bench_tests).
- `cargo test --locked`: 556 lib tests and 11 bin tests passed, 0 failed.

## What was run

`./target/debug/ai_bench --repeat 5` on the 9 synthetic CI cases, built-in targets:

- replay: 45/45 reruns identical, 45/45 shuffled-list reads identical, 0 mismatches
- verdict: 8/9 cases with one verdict; changed in `ci08_two_replies_verdict_flip`
- score: 7/9 cases with one score; spread largest 8, p90 8 over 6 scored cases
- fields that differed: must_have_skills (1 case), signals (2 cases)
- drop confusion per read: tp 13, fp 0, fn 2, tn 30
- verdict agreement with the hand label: 43/45 reads
- band hits: 25/25 scored reads; stretch reads above cap: 0/5

The 2 fn reads and the 2 disagreeing reads are the same flip case (ci08), which is intended.

`--fit-config` was checked with a scratch YAML file (its hash printed, contents not). A missing file and `--repeat 0` both exit 2 with no file contents echoed.

## Scope notes

- `ai-bench` was not on `main`. The EVO-10c version lives only on the unmerged branch `yaaf-some/evo-10c`. This PR adds a standalone `crates/api/src/bin/ai_bench.rs` built on `fit::assess`, not a port of that branch.
- Only synthetic cases are embedded. The report prints case ids, field names and numbers. A test checks the report holds no posting text or fact values.
- Golden data (`DATA_DIR/bench/golden/`) is not read by this binary. The host run in EVO-11 plan 4.4 is not part of this PR.
- Band ranges in the synthetic cases are guesses for the built-in config, reported and not asserted.
