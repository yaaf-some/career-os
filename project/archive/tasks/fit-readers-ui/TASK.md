# fit-readers-ui — Unified ranking expression & web UI

## Why

API readers and the React PWA still use legacy scoring paths. Move readers to one ranking expression (`FIT_MODE=on` uses `fit_score`) and wire the web UI.

## Done when

- [ ] API readers share one ranking expression switched by `FIT_MODE`
- [ ] `web/` typecheck, tests, and build pass with the fit fields wired
- [ ] `check.md` written with `pass`

## Verify

```bash
cargo test --locked && cd web && npm run typecheck && npm test && npm run build
```
