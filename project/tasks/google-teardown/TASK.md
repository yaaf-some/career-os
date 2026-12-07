# google-teardown — Final Google path & dependency removal

## Why

Google OAuth and write paths were retired, yet Rust source files still contain dead `google` references and dependencies.

## Done when

- [ ] Remaining dead `google` references and unused dependencies removed from `crates/`
- [ ] `cargo fmt`, `clippy -D warnings`, and `cargo test --locked` pass
- [ ] `check.md` written with `pass`

## Verify

```bash
cargo test --locked
```
