# web/ (React 19 PWA)

Vite, TypeScript, Tailwind (base reset only), TanStack Router and Query. Root rules are in `../AGENTS.md`. The UI rules are in `../docs/ui-contract.md`, and every change under `web/` is held to them.

## Checks (what CI runs)

Run from `web/`:

- `npm ci --no-audit --no-fund`
- `npm run typecheck`
- `npm test` (vitest; includes `rebuildAccents.test.ts`, `routes.test.tsx` and `no-html-sinks.test.ts`)
- `npm run build`

Source: `.github/workflows/ci.yml`, the `web` job.

## Map (`src/`)

- `main.tsx`: entry point.
- `routes/router.tsx`: the app's two places, Today (`/`) and Search (`/search`); every old address redirects to one of them.
- `rebuild/`: the app, phone first: the shell, the You sheet, the accent, the briefing (Today) and the screens to come. Its styles are `rebuild/rebuild.css`, scoped to `.rb`. Direction and next steps: `../docs/design/handoff.md`. (The name is historical; the old screens it replaced were deleted on 2026-12-09.)
- `api/`: `client.ts` (the API client), `core.ts` (requests, the write header), `queries.ts` (TanStack Query hooks), `types.ts`, `jobs.ts` (API shapes to web shapes), `demoData.ts` (used only in `VITE_DEMO_MODE=true` builds).
- `index.css`: the base reset only.
- `__tests__/`: vitest suites. `rebuildHarness.tsx` opens the app with a mocked API; `fixtures/` holds the test data.
- `../public/sw.js`: service worker for Web Push only. No offline fetch caching.

## Watch out for

- **Demo data:** only in `VITE_DEMO_MODE=true` builds. A live app shows the real 4xx/5xx error.
- **The API is the Worker** (`../worker/`). Routes it does not serve yet (AI, profile, tailoring, mail, calendar) return 404 until their phase. Do not add client code for routes that do not exist; `api/client.ts` still has some from the old app, to be trimmed as screens land.
- **Every write sends `X-CareerOS-Client: web`** (`src/api/core.ts`); the Worker refuses writes without it.
- **Design intent** is in `../docs/design/handoff.md`: phone first, a morning briefing plus a one-at-a-time session, a status board, a chosen accent.
- **The API cannot back every prototype idea yet.** Per-requirement coverage (the strip) and cover-note claims need extraction, facts and tailoring (phase 3). Do not fake them in the UI; show what the API returns, such as the match score and summary.

## Where to read more

- `../docs/ui-contract.md`: tokens, type, depth, motion, accessibility.
- `../docs/architecture.md`: how the web app is served and secured.
