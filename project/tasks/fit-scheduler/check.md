pass

# fit-scheduler check

Branch `feat/fit-scheduler` from `main` at 3da7dee. CI's exact commands, run from the repo root.

## 1. `cargo fmt --all --check`

Exit 0, no output.

## 2. `cargo clippy --all-targets --all-features -- -D warnings`

Exit 0. Finished with no warnings.

## 3. `cargo test --locked -p career-os-api fit`

```
test result: ok. 84 passed; 0 failed; 0 ignored; 0 measured; 449 filtered out; finished in 3.12s
```

New tests in `fit::schedule` (all pass):
- a_config_change_rescores_each_job_once_and_calls_no_model
- an_engine_version_change_rescores_the_job
- a_rescore_does_not_overwrite_a_result_claimed_meanwhile
- the_hourly_pass_scores_new_jobs_and_rescores_old_ones
- replay_reproduces_a_stored_result
- replay_flags_a_stored_result_that_does_not_reproduce
- replay_only_checks_results_made_under_the_current_config
- replay_skips_a_job_edited_since_its_result

## 4. `cargo test --locked` (full workspace)

```
test result: ok. 68 passed; 0 failed; 0 ignored
test result: ok. 533 passed; 0 failed; 0 ignored   (career-os-api)
```
Other test binaries: 0 tests, 1–2 ignored (pre-existing). Exit 0.
