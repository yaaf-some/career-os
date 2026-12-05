# EVO-17 · Test pyramid: land or park the Vitest migration

**Phase:** 3 · **Status:** open, **in flight** · **Blocked by:** none · **Blocks:** any safe handover

## Why
Six Vitest specs were written, fifteen Playwright files deleted, and **31 files sit uncommitted** on
`feat/add-floorplan-submodule`, with a `KANBAN.md` listing six failing areas. The repo cannot be handed to
anyone — human or agent — without stepping in this. It is also the first ticket executed under the new
structure, so it is the proof the structure works.

## Done when
- [ ] Either all six spec files pass with Playwright gone and `e2e/README.md` describing the new suite; **or** the WIP is committed on its own branch and this ticket reset with a written reason.
- [ ] `e2e/KANBAN.md` and `debug-test.mjs` are gone (scratch, not documentation).
- [ ] The `ECONNREFUSED` in `globalSetup` is fixed, so `npm test` is one command.

## Where it lives
- `e2e/specs/*.test.ts` — the six new specs
- `e2e/lib/`, `e2e/vitest.config.ts`, `e2e/tsconfig.json` — harness
- `e2e/README.md` — how to run it

## Verify
```bash
cd e2e && npm test
ls e2e/specs/*.spec.ts 2>/dev/null   # must be empty
```
Pass: six green, no Playwright spec left, no scratch files.

## Notes
- Failing areas per `KANBAN.md`: server startup, boot-and-routes, live-crud-and-layout, touch-and-triage, editor-paste-and-print, passkey-and-unlock, http-and-scanner.
- Playwright is allowed again by owner decision where real behaviour needs it; screenshot tests are not.
- **The plan below predates ADR-014.** `scripts/ci-local.sh` is gone; the e2e suite belongs in
  `.github/workflows/ci.yml` as its own job, triggered by `e2e/**`. Read the plan for the test work, not for
  the CI wiring.
