# Contract — EVO-04

## Inputs
- `project/tickets/EVO-04-caddy-edge/TICKET.md`
- `docs/architecture.md` § System Topology, § Network & Storage Boundaries
- `docs/trust.md` §1 Network & Identity Boundary
- `docker-compose.yml`, `deploy/`

## May touch
- `docker-compose.yml`, `deploy/**`, `crates/api/src/config.rs`, `web/public/**`, `.env.example`, `docs/**`

## Check
```bash
docker compose config -q && curl -sS https://career.example.com/readyz
```
`pass` = valid certificate, the right user signed in, no published app port.
