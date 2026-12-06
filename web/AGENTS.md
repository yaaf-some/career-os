# web/ (React 19 PWA)

Vite, TypeScript, Tailwind, `@base-ui/react`, TanStack Router, Query and Table, Lexical. Root rules are in `../AGENTS.md`. The UI rules are in `../docs/ui-contract.md`, and every change under `web/` is held to them.

## Checks (what CI runs)

Run from the repo root. Heavy runs go through the queue: `scripts/queue.sh npm test --prefix web`.

- `npm ci --no-audit --no-fund` (in `web/`)
- `npm run typecheck`
- `npm test` (vitest; includes `uiContract.test.ts` and `tokenContrast.test.ts`)
- `npm run build`

Source: `.github/workflows/ci.yml`, the `web` job.

## Map (`src/`)

- `main.tsx`: entry point.
- `routes/`: TanStack Router routes. Old addresses redirect here.
- `features/`: one folder per screen: `today/`, `jobs/`, `job/`, `new/`, `profile/`, `sources/`, `ai/`, `settings/`, `setup/`.
- `components/`: shared UI, built on `@base-ui/react`.
- `api/`: `client.ts` (the API client), `types.ts`, `demoData.ts` (used only in `VITE_DEMO_MODE=true` builds).
- `index.css`: the one semantic token layer (Warm Paper light, Monochrome dark).
- `lib/`: helpers.
- `__tests__/`: vitest suites. `fixtures/` holds the test data.
- `../public/sw.js`: service worker for Web Push only. No offline fetch caching.

## Watch out for

- **Demo data:** only in `VITE_DEMO_MODE=true` builds. A live app shows the real 4xx/5xx error (see `../docs/system/web.md`).
- **`getLinearStatus()`** in `src/api/client.ts` calls `GET /api/integrations/linear`, which no route serves (Linear removed in EVO-24). Remove it with the web PR that owns that screen.
- **`uiContract.test.ts`** still says the contract lives in `AGENTS.md`. The contract is `docs/ui-contract.md`.

## Where to read more

- `../docs/ui-contract.md`: tokens, type, layout, accessibility.
- `../docs/system/web.md`: what each screen does.
- `../docs/design/`: visual direction.
