# fit-bench — Agreement & stability metrics in ai-bench

## Why

We need repeatable agreement and stability numbers before switching `FIT_MODE=on`. Add `--fit-config` and `--repeat N` to `ai-bench`.

## Done when

- [ ] `ai-bench` supports `--fit-config <path>` and `--repeat N` with synthetic CI cases
- [ ] Reports replay, verdict/score stability, confusion counts, and band hits without leaking golden data
- [ ] `check.md` written with `pass`

## Verify

```bash
cargo test --locked -p career-os-api bench
```
