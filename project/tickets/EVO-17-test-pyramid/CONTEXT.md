# Contract — EVO-17

## Inputs
- `project/tickets/EVO-17-test-pyramid/TICKET.md`
- `e2e/README.md`, `e2e/specs/*.test.ts`, `e2e/lib/`
- `docs/architecture.md` § Deployment (how the app is served locally)

## May touch
- `e2e/**`, `package.json` in `e2e/`, `.github/workflows/**` (only if a stale Playwright job remains)

## Check
```bash
cd e2e && npm test
```
`pass` = all six spec files green, no `*.spec.ts`, no scratch files. `fail: <area>` goes in `evidence/check.md`.
