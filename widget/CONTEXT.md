# Scriptable iOS Widget (`widget/`)

## Job
iOS home-screen and lock-screen Scriptable widget displaying the daily Today briefing from `GET /api/today`.

## Read Scope
- `docs/runbooks/widget.md` (Keychain setup, sizes, error states)
- `docs/runbooks/secrets.md` (`career-os-widget` Access service token scope)

## Invariants
- Read-only against `GET /api/today` using the `career-os-widget` service token stored solely in iOS Scriptable Keychain (never hardcoded in script source).
- Plain, concise copy matching `Today` briefing counts; zero PII or secrets in repository files.
- `credentials` (the daily key check's lines) is optional in the response, so an older Worker still works; any line is shown before the follow-ups.

## Write Scope
- `widget/today.js` (not a CODEOWNERS path: auto-merges on `CI Gate`).

## Verification Gate
Verify against `apps/worker/src/routes/today.ts` response schema and `docs/runbooks/widget.md` checklist on device.
