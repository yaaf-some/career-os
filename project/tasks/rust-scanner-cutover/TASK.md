# rust-scanner-cutover — In-process Rust scanner & Node retirement

## Why

Scanning currently runs through the Node `scanner/` sidecar. Cut over to the in-process Rust scanner and retire `scanner/`.

## Done when

- [ ] In-process Rust scanner handles scheduled and manual scans
- [ ] Node `scanner/` sidecar retired from compose and repo
- [ ] `check.md` written with `pass`

## Verify

```bash
cargo test --locked
```
