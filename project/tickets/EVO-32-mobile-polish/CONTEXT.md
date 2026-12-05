# Contract — EVO-32

## Inputs
- `project/tickets/EVO-32-mobile-polish/TICKET.md`
- `docs/ui-contract.md`
- `web/src/index.css` (tokens, the iOS field rule)
- `web/src/features/profile/`

## May touch
- `web/src/features/profile/**`, `web/src/components/ui/**`, `web/src/index.css`, `web/src/__tests__/**`

## Check
```bash
npm test
```
`pass` = the viewport assertion holds on `/profile`, the editor keeps the caret visible, desktop unchanged.
Manual iPhone pass recorded in `evidence/`.
