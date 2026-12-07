# ai-discovery — Fetched posting text & discovery hits

## Why

Store fetched posting text and discovery hits behind the Rust posting guard once the Rust scanner cutover is live.

## Done when

- [ ] Fetched posting text and discovery hits stored behind the Rust posting guard
- [ ] Unit/integration tests cover untrusted posting isolation
- [ ] `check.md` written with `pass`

## Verify

```bash
cargo test --locked -p career-os-api discovery
```
