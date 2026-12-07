# fit-scheduler — Hourly fit batch & zero-LLM rescore

## Why

Shadow mode needs an hourly scheduler to score backlog jobs and automatically rescore when `config_hash` or engine version changes without burning LLM calls.

## Done when

- [ ] Hourly fit batch runs in shadow mode and writes `job_fit` rows
- [ ] `config_hash` / engine version change triggers zero-LLM rescore + nightly replay check
- [ ] `check.md` written with `pass`

## Verify

```bash
cargo test --locked -p career-os-api fit
```
