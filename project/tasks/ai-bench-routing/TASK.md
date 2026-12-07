# ai-bench-routing — Local AI bench & model routing

## Why

We need measured accuracy and latency across local models against a frozen golden set in `DATA_DIR` before locking routing defaults.

## Done when

- [ ] `ai-bench` evaluates the frozen golden set across four metrics per task
- [ ] Measured winner per task recorded without committing golden data
- [ ] `check.md` written with `pass`

## Verify

```bash
cargo test --locked -p career-os-api ai
```
