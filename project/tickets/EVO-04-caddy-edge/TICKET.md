# EVO-04 · Caddy tailnet edge

**Phase:** 3 · **Status:** open · **Blocked by:** none · **Blocks:** nothing (but it changes the PWA origin)

## Why
The app publishes `127.0.0.1:8080` and trusts whatever identity header arrives on it. There is no TLS edge
of its own, so any local process can forge `Tailscale-User-Login`. A custom Caddy build that joins the
tailnet as its own node gives a real certificate, a real identity, and no host port.

## Done when
- [ ] Custom Caddy (xcaddy: `dns.providers.cloudflare` + `tailscale/caddy-tailscale`) runs as a compose service and joins the tailnet as its own node.
- [ ] `career.example.com` points at that node's tailnet IP over a DNS-only A record and serves the app with a valid certificate.
- [ ] Caddy sets the identity header; `AUTH_USER_HEADER` matches it; the wrong user is refused.
- [ ] App and scanner publish no host ports; `docker compose port career-os-app 8080` prints nothing.
- [ ] The PWA on the old origin shows a reinstall notice (Safari has no `migrate_from`).
- [ ] Trivy covers the Caddy image; docs and `CAREER_OS_CORS_ORIGIN` updated.

## Where it lives
- `docker-compose.yml` — app, scanner, and the new `caddy` service
- `deploy/` — Caddyfile template and host notes
- `crates/api/src/config.rs` — `AUTH_USER_HEADER`, CORS origin
- `web/public/` — reinstall notice

## Verify
```bash
docker compose config -q
curl -sS https://career.example.com/readyz   # from another tailnet node
docker compose port career-os-app 8080       # must print nothing
```
Pass: valid certificate, correct identity, app unreachable except through Caddy.

## Notes
- Owner-only: the domain and the Cloudflare token. Placeholders only in the repo.
