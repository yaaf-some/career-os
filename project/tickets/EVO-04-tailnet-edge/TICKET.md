# EVO-04 · Edge hardening (tailnet-native, no extra component)

**Phase:** 3 · **Status:** open · **Blocked by:** none · **Blocks:** nothing

## Why

The original plan was a custom Caddy build joining the tailnet, Cloudflare DNS-01 and an own domain. That
predates the fact that `tailscale cert` + `tailscale serve --https` already terminate TLS with a
publicly-trusted certificate for `<host>.<tailnet>.ts.net` — which is what runs today. Adding Caddy buys one
thing (a vanity hostname) and costs a container, a DNS token, an xcaddy build in CI, and a PWA origin
migration that Safari cannot do gracefully.

For a system whose client is deliberately the last priority, that trade is wrong. This ticket keeps the
security value and drops the component.

## Done when

- [ ] Proven, not assumed: the app publishes nothing but `127.0.0.1:8080`, and the only ingress is `tailscale serve`. The check is in `evidence/check.md`.
- [ ] TLS is tailnet-native: certificate obtained with `tailscale cert`, expiry and renewal documented, and a check that fails loudly before it lapses.
- [ ] Security headers verified over HTTPS, not just over localhost: CSP, HSTS, `frame-ancestors`, `X-Content-Type-Options`.
- [ ] The trust assumption is written down: the identity header is trusted *because* only the tailnet proxy can reach the port — plus what breaks if that stops being true.
- [ ] A recorded decision: stay on `*.ts.net`, or take the own-domain path later. If own domain, note that the hostname is published in Certificate Transparency logs.

## Where it lives

- `docker-compose.yml` — the published port (should be loopback only)
- `crates/api/src/middleware/security_headers.rs` — the headers
- `docs/trust.md` §1 — the identity boundary
- `deploy/` — host notes for `tailscale serve`

## Verify

```bash
docker compose port career-os-app 8080          # must print 127.0.0.1:8080 only
curl -sSI https://<host>.<tailnet>.ts.net | grep -iE 'strict-transport|content-security-policy'
tailscale cert --help && tailscale status --json | jq '.Self.CertDomains'
```

## Notes

- The PWA origin only matters if the client comes back to life. If it does, revisit this — and budget for
  iPhone users reinstalling, because `migrate_from` is unsupported on Safari.
- No Cloudflare token, no xcaddy, no DNS-01. If a later requirement genuinely needs a custom hostname, that
  is a new ticket with its own justification.

## On trend (Dec 2026)

- **Fewer components wins.** The current practice is to terminate at the platform edge you already run, not
  to add a proxy to prove you can configure one.
- **Certificate Transparency is part of the threat model.** `tailscale cert` publishes the machine name in a
  public append-only log; that is fine for `your-mac-mini.your-tailnet.ts.net`, not for a name containing anything
  personal.
- **Headers are the cheap win.** CSP is already set in Axum; HSTS and `frame-ancestors` cost nothing and are
  the first thing a scanner checks.
