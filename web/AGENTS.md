# web/ (React 19 PWA)

Vite, TypeScript, TanStack Router and Query, and plain CSS. Root rules are in `../AGENTS.md`. The UI rules are in `../docs/ui-contract.md`, and every change under `web/` is held to them.

## Checks (what CI runs)

Run from `web/`:

- `npm ci --no-audit --no-fund`
- `npm run typecheck`
- `npm test` (vitest)
- `npm run e2e` (Playwright, WebKit at two iPhone sizes plus Chromium at Pixel 7 and desktop sizes, against a `VITE_DEMO_MODE=true` build it makes itself in `dist-demo/`; needs `npx playwright install webkit chromium`; CI job `e2e`)
- `npm run build` (then `scripts/budget.mjs`, the JavaScript budget: what `index.html` loads up front is held to 160 KB gzip of JavaScript and 10 KB of CSS, and each chunk loaded later through `import()` to 420 KB; the build fails over budget. Raise a number only in a PR that says why.)

Source: `.github/workflows/ci.yml`, the `web` job.

## Map (`src/`)

- `main.tsx`: entry point.
- `routes/router.tsx`: the app's three places, the sea (`/`, lazy, which hides the bottom bar), Today (`/today`) and Search (`/search`), and the session (`/session`, which hides the bottom bar too). `/next`, where the app was previewed, redirects to the sea; anything else is "Not here."
- `app/world/`: the sea (the WaterLine design, `../docs/design/rebuild-goal.md`): one world you sail and dive through, loaded only at `/` with its own `world.css`. `world.ts` is its geometry and every pure rule that turns the API's data into the scene (who floats, the stone that holds a job under, the stakes on the shore, the bottles out at sea and which is due a nudge, the ones quiet long enough to reach the Horizon, the Sky's weekly tide and mist, the Deep's weights, what rests on the Seabed, the ice house, the headings); `camera.ts` moves the camera frame by frame (trips, drags, the spring, fog and dive tint); `Port.tsx`, `Shore.tsx`, `Surface.tsx`, `Sea.tsx` (Out at sea), `Horizon.tsx` (the edge, with its keep waiting or let go card), `Sky.tsx` (the tide almanac and the mist, over the Surface), `Shallows.tsx`, `Deep.tsx` (the weights that hold jobs under) and `Seabed.tsx` (what you let go) are the nine places; `Chart.tsx` is the map and the light; `Logbooks.tsx` holds the sheets a sign, a float, a stone, a bottle on the shore, a bottle at sea, a weight in the Deep or a card on the Seabed opens; `art.tsx` the shared drawings. Tests: `__tests__/world.test.ts`, `__tests__/camera.test.ts`, and the sea's specs in `e2e/app.spec.ts`.
- `app/`: the app, phone first: the shell, the You sheet, the accent, the briefing (`Today.tsx`, `briefing.ts`, the ring in `Ring.tsx` with today's count on this device in `dayCount.ts`, the week's recap in `YourWeek.tsx` and `week.ts`), the session (`Session.tsx`, the batch in `queue.ts`, the requirement strip in `Strip.tsx`), the board (`Search.tsx`, `board.ts`, the row sheet in `RowSheet.tsx`), the fact bank inside the You sheet (`YouFacts.tsx`, `facts.ts`) and adding a job (`AddJob.tsx`, opened from Today and Search, with what was pasted read in `parsePosting.ts`), and the cover note on the send step (`CoverNote.tsx`, with the plain line for each refusal code in `refusals.ts`), and the cover-note page in You (`CoverNoteSettings.tsx`: the three templates and the settings, with the limits and helpers in `coverSettings.ts`), and the tailored CV beside the cover note (`TailoredCv.tsx`, ADR-027) with its page in You (`CvSettings.tsx`: the CV templates, through the same editor, and the sections; the baseline template and sections it offers are in `cvBaseline.ts`), and PDF and Word export of an approved note or CV (`ExportButtons.tsx`, the document model in `docModel.ts`, and `exportRender.ts`, which loads pdfmake and docx.js only on the first tap; keep it behind `import()`). Its styles are `app/app.css` (the reset, the tokens, the twelve accents), scoped to `.app`. Direction and next steps: `../docs/design/handoff.md`.
- `api/`: `request.ts` (one way to call the Worker: the client header, `ApiError`), `api.ts` (the Worker's response types, the calls, the query hooks), `demo.ts` (fixed data, used only in `VITE_DEMO_MODE=true` builds).
- `__tests__/`: vitest suites. `harness.tsx` opens the app with the API answered from test data.
- `e2e/` (`web/e2e/`, outside `src/`): Playwright specs (`app.spec.ts`) and helpers (`fixtures.ts`: fails on console errors, axe, overflow, target size). `playwright.config.ts` runs two WebKit and two Chromium projects. `@playwright/test` is pinned exactly and `playwright-core` is overridden to match, because the cloud image's WebKit build matches Playwright 1.63; bump both together with the setup script.

## Watch out for

- **Demo data:** only in `VITE_DEMO_MODE=true` builds. A live app shows the real 4xx/5xx error, never demo data.
- **The API is the Worker** (`../worker/`). The client reads the Worker's shapes as they are; there is no mapping layer. Add a call to `api/api.ts` in the same PR as the screen that uses it, and never for a route the Worker does not serve.
- **Every call sends `X-CareerOS-Client: web`** (`src/api/request.ts`); the Worker refuses writes without it.
- **Design intent** is in `../docs/design/handoff.md`: phone first, a morning briefing plus a one-at-a-time session, a status board, a chosen accent; and the sea at `/` (`../docs/design/rebuild-goal.md`), which shows the same data as a place and hands off to those screens for lists.
- **The API cannot back every prototype idea yet.** The strip is real (`app/Strip.tsx`, `GET /api/jobs/:id/fit`); the cover note and the tailored CV are real (`app/CoverNote.tsx`, `/api/jobs/:id/draft`; `app/TailoredCv.tsx`, `/api/jobs/:id/cv`), and their text is only the owner's words, facts copied byte for byte, and slot values. Do not fake claims in the UI; show what the API returns.

## Where to read more

- `../docs/ui-contract.md`: tokens, type, depth, motion, accessibility.
- `../docs/architecture.md`: how the web app is served and secured.
