# fit-shadow-run — Run fit engine in shadow mode

## Why

`fit::assess()` and `FIT_MODE` exist, but nothing runs the fit engine on incoming jobs yet. This slice records `job_fit` rows in shadow mode without changing any job status.

## Done when

- [ ] `crates/api/src/fit/run.rs` runs `assess()` on unassessed jobs and writes `job_fit` in one transaction per job
- [ ] Mid-run job edits drop the stale result; shadow mode changes zero job statuses
- [ ] `check.md` written with `pass`

## Verify

```bash
cargo test --locked -p career-os-api fit
```
