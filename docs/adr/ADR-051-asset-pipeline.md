# ADR-051: One Asset Pipeline for Three.js and Godot

- **Status:** accepted 2026-12-20 (owner: "Set it up", then "Go"); amends `ADR-050` §3
- **Builds on:** `ADR-050`, `docs/studio/toolchain.md` (PR #582), `apps/worker/src/csp.ts`

## Context
WaterLine now has three places that load the same 3D models: the game (`apps/web`, Three.js), the
wheelhouse (`apps/wheelhouse`, PR #581, an artifact host that may block Wasm) and the Godot test scene.
Each had its own copy of the trawler with no record of where it came from. The owner asked for a pipeline
that uses the best free or open-source tool at each step, not a default.

The toolchain survey (PR #582) found:
- meshopt compression with quantization is the smallest glTF geometry Three.js can load. Its decoder
  compiles Wasm on the main thread, which needs `'wasm-unsafe-eval'` in `script-src`, and nothing else.
- KTX2 textures need `worker-src 'self' blob:` as well, so they wait until textures are big enough to
  justify it.
- Godot 4 reads `KHR_texture_basisu` and `EXT_texture_webp`, but not meshopt, Draco or
  `KHR_mesh_quantization`.
- Worker static assets serve files up to 25 MiB for free from the same origin.

## Decision
1. **`packages/assets` owns every model.** `manifest.json` lists each asset's version, its source (a
   builder `.py` in git, or masters in R2), one export per profile, and the app files that copy it.
2. **One Blender export, three profiles.** Headless Blender writes one raw GLB; glTF Transform 4 makes
   `web` (meshopt + quantization), `embed` (quantization, no Wasm) and `godot` (plain).
3. **Content-hashed names.** Exports are `<id>.<profile>.<sha256 first 12>.glb`, so a URL never changes
   meaning.
4. **Storage.** Exports up to 1 MiB live in git and ship as Worker static assets. Masters and bigger
   exports go to R2 bucket `waterline-assets` (`sources/<id>/v<N>/…`, `exports/<id>/…`), uploaded with
   the `cf` CLI under the machine's own login.
5. **CI checks, never uploads.** The `assets` job runs `pnpm --filter @career-os/assets verify` and the
   tests, which load every profile with Three.js r187. It needs no secrets.
6. **Security policy (amends `ADR-050` §3).** `script-src` becomes `'self' 'wasm-unsafe-eval'` so the
   meshopt decoder can compile Wasm. `'unsafe-eval'` stays out, and `worker-src 'none'` stays, so code
   must not call `MeshoptDecoder.useWorkers()`.

## Consequences
- The trawler is the first asset: web 52 KB, embed 70 KB, godot 136 KB. The web export is above
  `ADR-050`'s 40 KB per-hero target, but inside `budget.mjs`'s 350 KB cap.
- Copies for apps that are not on `main` yet are skipped by `verify` until those apps land; then
  `pnpm assets sync` writes them.
- KTX2 is a later decision: it needs `worker-src 'self' blob:` and pays off once decoded textures pass
  about 30 MB.
