# tailnet-edge — Native tailnet TLS & loopback edge

## Why

`career-os-api` needs tailnet-native TLS, a loopback-only host port, forged-header verification, and the trust assumption documented (no Caddy).

## Done when

- [ ] Loopback bind + tailnet TLS setup verified without Caddy
- [ ] Forged-header check passes; `docs/trust.md` updated with the trust assumption
- [ ] `check.md` written with `pass`

## Verify

```bash
cargo test --locked
```
