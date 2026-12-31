# Web App (`apps/web/`)

## Job
Phone-first React 19 + Vite 8 + TanStack Router/Query PWA serving one screen at `/`: a continuous Three.js Waterline cove with sailing, fishing, real job reports, Logbook, Chart and Inventory. The released foreman's wharf is provisional; the current design target is one live-aboard boat, exterior sailing and first-person aboard. New biomes/map expansion remain paused. Keep direct job access even if the renderer fails; `/today`, `/search`, `/session` are retired, `/next` redirects to `/`.

## Read Scope
- Before Waterline work, read [current product specification](../../docs/design/waterline-spec.md), [priorities](../../docs/design/waterline-roadmap.md) and [supporting art guide](../../docs/design/art-style.md). Approved concept books and Field Notes govern visual direction.
- [UI contract](../../docs/ui-contract.md) (tokens, type, depth, touch targets, accessibility).
- [World context](src/app/world/CONTEXT.md) before editing anything under `world/`.

## Invariants
- Every style lives in `app.css` or lazy `world/world.css` under `.app` (`oklch` tokens only, no CSS frameworks).
- Target browser is **iOS Safari / WebKit** (both Safari-with-toolbars and installed PWA).
- Every API call goes through `clientFetch` in `src/api/request.ts` (`X-CareerOS-Client: web`, `ApiError` on any failure). Every call uses `rpc` from `src/api/rpc.ts` (`hc<AppType>`, ADR-039): input and response types come from the Worker's routes, so write a new type as an `InferResponseType` or `InferRequestType`, never by hand, and give the Worker route a `validate()` or `jsonBody()` so the input is typed too. `AppType` is a type-only import from the Worker's emitted declarations (`pnpm typecheck` runs `pnpm --filter @career-os/worker types` first); never import Worker source. Never show `demo.ts` data in live builds or invent facts the Worker did not return.
- `cloudflare.config.ts` here is the Worker's one Cloudflare config (ADR-042; owner-gated, CODEOWNERS). `pnpm build` runs `cf build` into `.cloudflare/output/` (git-ignored); `pnpm build:check` is the credential-free `cf deploy --prebuilt --dry-run`. The e2e demo build (`VITE_DEMO_MODE=true`) skips the Worker plugin and writes `dist-demo`.
- JS/CSS & 3D asset budgets enforced by `scripts/budget.mjs`: first-load JS <= 160 KB gzip, first-load CSS <= 10 KB gzip, lazy chunk <= 420 KB gzip (three.js sits alone in the `boatScene` chunk), and `models/` 3D binary assets <= 350 KB each / <= 2000 KB total raw (`ADR-050`). Models in `public/models/` come from `packages/assets` (`pnpm assets sync`, `ADR-051`); load them with `GLTFLoader.setMeshoptDecoder(MeshoptDecoder)` and never `useWorkers()`.

## Write Scope
- Components in `src/app/`, API calls/hooks in `src/api/`, unit tests in `src/__tests__/`, Playwright WebKit specs in `e2e/`.
- Changes to the root `package.json` are owner-gated (CODEOWNERS, `ADR-041`).

## Verification Gate
```sh
pnpm lint && pnpm --filter @career-os/web typecheck && pnpm --filter @career-os/web test && pnpm --filter @career-os/web build && pnpm --filter @career-os/web e2e
```
For any PR modifying `src/app/world/stage/`, also run `pnpm lookdev:snap` and visually inspect the captured presets (`ADR-050`).

The real fit response's optional `brief.findings` supplies compact report provenance (Worker CONTEXT). The catch/Logbook fit line must not call an unread, unknown, stale or partial report a strong match, even if its stored score is high. Existing report art/layout and demo routing are unchanged.

Optional real-mode Haul uses `useCatchBox`: the sea Wet Note offers Stow beside direct Read/Keep/Let go; four persistent occurrences maximum. Stow is enabled after a single fresh decision-generation read and retries use the same generation and request token. Only confirmed pending holds appear on the actual catch table or Menu Haul. Keep/Let go from held notes/report resolves the exact occurrence; normal Board/Inventory remain available without fishing. Demo and lookdev never simulate durable stow.

Delayed catch acknowledgements (#790) may not overwrite a newer haul read or close a different report. Confirm Keep against fresh authoritative catch/tracker and job status, fetching exact job detail only if the refreshed Jobs list omits it.
