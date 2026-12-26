# Web App (`apps/web/`)

## Job
Phone-first React 19 + Vite 8 + TanStack Router/Query PWA serving one screen at `/`: since W2–W3b the Boat sits in a sculpted 3D continuous bay (`three/webgpu` + TSL Gerstner ocean over a sea gradient, `src/app/world/Stage.tsx`, ADR-044, ADR-048, #448, #526), with a split-screen floating joystick and full horizontal camera orbit, Bellwatch lighthouse, Millhaven shipyard, southern breakers and chart sightings, 10-segment deep abyssal leviathan, diegetic buoy tags & *Dredge* catch timing ring into the wet-note catch and unified logbook job page (zero `RowSheet`), `Chart` (`places="four"`, four warm lamp colours, solar `light.ts` day↔night tones), and Reduce Motion opacity crossfade. There are no list screens, no bottom bar and no You sheet (`/today`, `/search`, `/session` show "Not here."; `/next` redirects to `/`).

## Read Scope
- Before WaterLine work, read the [owner-approved A/B/C hybrid](../../docs/design/art-style.md), inspect the [relevant boards](../../docs/design/art-references/README.md) and check the [roadmap](../../docs/design/waterline-roadmap.md). The hybrid governs conflicts with earlier briefs.
- `docs/ui-contract.md` (tokens, type, depth, touch targets, a11y)
- `docs/design/redesign-plan.md` and `docs/design/art-style.md` (the painted world being built, W2 onward)
- `docs/design/waterline-spec.md` (the old 9-place specification & Safari target)
- `apps/web/src/app/world/CONTEXT.md` before editing anything under `world/`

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
