# fit-picks-quality — Daily shortlist cap & source quality

## Why

Once jobs are scored, we need a daily shortlist cap with DST-safe timezone boundaries and per-source quality counts.

## Done when

- [ ] Daily shortlist cap respects DST-safe timezone boundaries
- [ ] Per-source quality counts exposed and tested
- [ ] `check.md` written with `pass`

## Verify

```bash
cargo test --locked -p career-os-api fit
```
