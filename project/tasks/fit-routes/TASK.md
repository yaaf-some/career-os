# fit-routes — Fit HTTP endpoints & OpenAPI schemas

## Why

Expose the fit engine over HTTP (`fit`, `rescore`, `reextract`, `preview`, `picks`, `sources`) with `utoipa` OpenAPI schemas.

## Done when

- [ ] `routes/fit.rs` implements all six endpoints with `utoipa` schemas
- [ ] Integration tests cover happy path and shadow/on behavior
- [ ] `check.md` written with `pass`

## Verify

```bash
cargo test --locked -p career-os-api fit
```
