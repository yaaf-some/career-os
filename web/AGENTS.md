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
- `features/`: one folder per screen: `today/`, `jobs/`, `job/`, `new/`, `profile/`, `sources/`, `settings/` (appearance and scoring rules). The old local-AI screen (`ai/`) was removed; `/ai` redirects to Today.
- `components/`: shared UI, built on `@base-ui/react`.
- `api/`: `client.ts` (the API client), `types.ts`, `demoData.ts` (used only in `VITE_DEMO_MODE=true` builds).
- `rebuild/`: the phone-first rebuild, served at `/next` beside the live screens until it replaces them (shell, You sheet, accent, then the screens). Its styles are `rebuild/rebuild.css`, scoped to `.rb`; its rules are the "Rebuild contract" in `../docs/ui-contract.md`. Direction and next steps: `../docs/design/handoff.md`.
- `index.css`: the one semantic token layer (Warm Paper light, Monochrome dark) for the live screens.
- `lib/`: helpers.
- `__tests__/`: vitest suites. `fixtures/` holds the test data.
- `../public/sw.js`: service worker for Web Push only. No offline fetch caching.

## Watch out for

- **Demo data:** only in `VITE_DEMO_MODE=true` builds. A live app shows the real 4xx/5xx error.
- **The API is the Worker** (`../worker/`). Routes it does not serve yet (AI, profile, tailoring, mail, calendar, commute, CalDAV) return 404 until their phase; screens that depend on them show the real error. Do not add client code for routes that do not exist.
- **Every write sends `X-CareerOS-Client: web`** (`src/api/core.ts`); the Worker refuses writes without it.
- **Design intent** is in `../docs/design/README.md` and `../docs/design/handoff.md`. The owner has decided the direction (phone first, a morning briefing plus a one-at-a-time session, a status board, a chosen accent); the live screens are being replaced by `rebuild/`.
- **The API cannot back every prototype idea yet.** Per-requirement coverage (the strip) and cover-note claims need extraction, facts and tailoring (phase 3). Do not fake them in the UI; show what the API returns, such as the match score and summary.

## Where to read more

- `../docs/ui-contract.md`: tokens, type, layout, accessibility.
- `../docs/architecture.md`: how the web app is served and secured.
