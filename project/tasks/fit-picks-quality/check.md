pass

# fit-picks-quality check

Branch `feat/fit-picks-quality` from `main` (246538b).

- `cargo fmt --all --check`: pass
- `cargo clippy --all-targets --all-features -- -D warnings`: pass
- `cargo test --locked -p career-os-api fit`: pass (96 tests)
- `cargo test --locked`: pass (all suites, 0 failed)

What is covered:

- DST-safe shortlist day bounds (`fit/shortlist.rs`): a day runs from `build_at` to the next day's `build_at` as instants in the zone. Tests use a US-style zone with a spring-forward gap and a fall-back repeat: a 23-hour day, a 25-hour day, a skipped build time moving forward, and a repeated build time taking the earlier instant.
- Daily cap: `select` takes the best scores at or above `min_score`, counts picks already made that day, and never wraps.
- Store (`fit/store.rs`): `build_day_picks` writes one day's picks in one transaction, in-window candidates only, each job picked at most once.
- Per-source quality counts: `source_quality` returns counts by verdict, at-min-score, and picked, per `(source_type, source_id)`.
