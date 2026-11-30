# Synthetic golden set

Everything here is invented: the people, employers, postings and numbers. `cargo test` runs the bench over it with the canned replies in `canned/` (anything without a file gets the mock provider's answer), so it runs offline and in CI.

It is also a "dossier-shaped" input for real runs: Candidate Meta facts, grouped skills, `Working hands-on`, prose project files and a synced report, all rendered by the app's own builders.

```text
cargo run --release -p career-os-api --bin ai-bench -- \
  --golden crates/api/bench/golden-synthetic --out /tmp/bench-reports --save-replies
```

`s06` is a tailor-only case that asks for claims no fact states. `d01` is a doc-digest case: the synthetic project report.
