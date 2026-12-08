# web/ (React 19 PWA)

Vite, TypeScript, Tailwind, `@base-ui/react`, TanStack Router, Query and Table, Lexical. Root rules are in `../AGENTS.md`. The UI rules are in `../docs/ui-contract.md`, and every change under `web/` is held to them.

## Checks (what CI runs)

Run from `web/`:

- `npm ci --no-audit --no-fund`
- `npm run typecheck`
- `npm test` (vitest; includes `uiContract.test.ts` and `tokenContrast.test.ts`)
- `npm run build`

Source: `.github/workflows/ci.yml`, the `web` job.

## Map (`src/`)

- `main.tsx`: entry point.
- `routes/`: TanStack Router routes. Old addresses redirect here.
- `features/`: one folder per screen: `today/`, `jobs/`, `job/`, `new/`, `profile/`, `sources/`, `ai/`, `settings/` (appearance and scoring rules).
- `components/`: shared UI, built on `@base-ui/react`.
- `api/`: `client.ts` (the API client), `types.ts`, `demoData.ts` (used only in `VITE_DEMO_MODE=true` builds).
- `index.css`: the one semantic token layer (Warm Paper light, Monochrome dark).
- `lib/`: helpers.
- `__tests__/`: vitest suites. `fixtures/` holds the test data.
- `../public/sw.js`: service worker for Web Push only. No offline fetch caching.

## Watch out for

- **Demo data:** only in `VITE_DEMO_MODE=true` builds. A live app shows the real 4xx/5xx error.
- **The API is the Worker** (`../worker/`). Routes it does not serve yet (AI, profile, tailoring, mail, calendar, commute, CalDAV) return 404 until their phase; screens that depend on them show the real error. Do not add client code for routes that do not exist.
- **Every write sends `X-CareerOS-Client: web`** (`src/api/core.ts`); the Worker refuses writes without it.
- **`getLinearStatus()`** in `src/api/client.ts` calls `GET /api/integrations/linear`, which no route serves (Linear removed). Remove it with the web PR that owns that screen.
- **`uiContract.test.ts`** still says the contract lives in `AGENTS.md`. The contract is `docs/ui-contract.md`.

## Where to read more

- `../docs/ui-contract.md`: tokens, type, layout, accessibility.
- `../docs/architecture.md`: how the web app is served and secured.
