# ADR-051: One Asset Pipeline, One Export per Model

- **Status:** accepted 2026-12-20 (owner: "Set it up", then "Go", then "use one good one and go with it"); amends `ADR-050` §3
- **Builds on:** `ADR-050`, `docs/studio/toolchain.md` (PR #582), `apps/worker/src/csp.ts`

## Context
WaterLine's 3D models had no single home and no record of where each copy came from. The owner asked
for a pipeline that uses the best free or open-source tool at each step, not a default, and then for one
good export per model rather than one per engine.

The toolchain survey (PR #582) found:
- meshopt compression with quantization is the smallest glTF geometry Three.js can load. Its decoder
  compiles Wasm on the main thread, which needs `'wasm-unsafe-eval'` in `script-src`, and nothing else.
- KTX2 textures need `worker-src 'self' blob:` as well, so they wait until textures are big enough to
  justify it.
- Worker static assets serve files up to 25 MiB for free from the same origin.

## Decision
1. **`packages/assets` owns every model.** `manifest.json` lists each asset's version, its source (a
   builder `.py` in git, or masters in R2), its one export, and where the app copy goes.
2. **One export.** Headless Blender writes a raw GLB; glTF Transform 4 makes the game file: quantized,
   meshopt-compressed, WebP textures. Another engine, if one is ever chosen, gets a one-off decompress
   step then.
3. **Content-hashed names.** Exports are `<id>.<sha256 first 12>.glb`, so a URL never changes meaning.
4. **Storage.** Exports up to 1 MiB live in git and ship as Worker static assets from
   `apps/web/public/models/`. Masters and bigger exports go to R2 bucket `waterline-assets`
   (`sources/<id>/v<N>/…`, `exports/<id>/…`), uploaded with the `cf` CLI under the machine's own login.
5. **CI checks, never uploads.** The `assets` job runs `pnpm --filter @career-os/assets verify` and the
   tests, which load every export with Three.js r187. It needs no secrets.
6. **Security policy (amends `ADR-050` §3).** `script-src` becomes `'self' 'wasm-unsafe-eval'` so the
   meshopt decoder can compile Wasm. `'unsafe-eval'` stays out, and `worker-src 'none'` stays, so code
   must not call `MeshoptDecoder.useWorkers()`.

## Consequences
- The trawler is the first asset: 52 KB, above `ADR-050`'s 40 KB per-hero target but inside
  `budget.mjs`'s 350 KB cap. The game still draws its own built-in trawler until a change loads it.
- KTX2 is a later decision: it needs `worker-src 'self' blob:` and pays off once decoded textures pass
  about 30 MB.
