pass

# fit-readers-ui check

Run from the repo root on branch `feat/fit-readers-ui`, after the change.

- `cargo fmt --all --check`: clean
- `cargo clippy --all-targets --all-features -- -D warnings`: clean
- `cargo test --locked`: 558 passed in the career-os-api lib, plus the other crates (0 failed)
- `cd web && npm run typecheck`: clean
- `cd web && npm test`: 38 files, 361 tests passed
- `cd web && npm run build`: built

Behaviour checked by tests:

- `rank_column(FitMode::On)` is `fit_score`; `FitMode::Shadow` is `tier1_score`.
- Today top matches and the to-apply list rank by the mode's column (`workspace::tests::top_matches_and_to_apply_rank_by_the_fit_mode`).
- Web maps `matchScore` from `rank_score` when sent, else `tier1_score` (`jobsMapping.test.tsx`).
