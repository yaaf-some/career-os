# Contract — EVO-04

## Inputs
- `project/tickets/EVO-04-tailnet-edge/TICKET.md`
- `docs/trust.md` §1 Network & Identity Boundary
- `docker-compose.yml`, `crates/api/src/middleware/security_headers.rs`

## May touch
- `docker-compose.yml`, `deploy/**`, `crates/api/src/middleware/security_headers.rs`, `docs/trust.md`, `docs/evidence/**`

## Check
```bash
docker compose port career-os-app 8080 && curl -sSI https://<host>.<tailnet>.ts.net | grep -i strict-transport
```
`pass` = loopback-only port, valid certificate, HSTS and CSP present on the HTTPS response.
