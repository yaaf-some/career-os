# WaterLine assets

One place for every 3D model the game, the wheelhouse and the Godot test use. Sources live here or in R2, one
Blender export feeds every engine, and the manifest records exactly which bytes each app ships
(`ADR-051`).

## Layout

```
packages/assets/
  manifest.json          every asset: version, source, masters in R2, one export per profile, who loads it
  src/<id>/              small text sources (a Blender builder .py)
  exports/<id>/          game-ready GLBs, named <id>.<profile>.<sha256 first 12>.glb
  blender/export_gltf.py headless Blender: .blend or builder .py -> raw GLB (one exporter for all engines)
  scripts/               the `pnpm assets` CLI, the optimizer, the checks
  test/                  manifest drift checks; every profile loads in Three.js r187
  .work/                 ignored: raw exports, and r2/, the local mirror of what goes to R2
```

R2 bucket `waterline-assets` holds what is too big or too raw for git:

```
sources/<id>/v<N>/<file>          .blend files, sculpts, full-size textures (masters)
exports/<id>/<id>.<profile>.<hash>.glb   exports over repoMaxBytes (1 MiB)
```

A name with a content hash never changes meaning, so it can be cached forever. A new export gets a new
name; `pnpm assets sync` removes the old copy from the apps.

## Add or change an asset

Run from the repo root, on a machine with Blender (`brew install --cask blender` on the Mac):

1. `pnpm assets add lighthouse --source path/to/lighthouse.blend --title "Bellwatch lighthouse"`
   (a builder `.py` is copied into `src/lighthouse/`; a `.blend` is staged as a master for R2)
2. Add the apps that load it under `consumers` in `manifest.json` (see the trawler).
3. `pnpm assets build lighthouse` exports, optimizes each profile, writes `exports/` and the manifest, and
   copies the files to the apps. A changed source bumps the version.
4. `pnpm assets upload lighthouse` sends masters and big exports to R2 with your own `cf login`.
5. `pnpm assets verify`, then commit `manifest.json`, `src/`, `exports/` and the app copies together.

`pnpm assets list` shows versions and sizes. `pnpm assets fetch <id>` pulls masters back from R2 on a
new machine. `--raw file.glb` skips Blender when a raw export already exists.

## Profiles

| Profile | For | Geometry | Extensions the loader needs |
| --- | --- | --- | --- |
| `web` | the game in `apps/web` (Three.js) | quantized, meshopt-compressed, reordered | `EXT_meshopt_compression`, `KHR_mesh_quantization` |
| `embed` | the wheelhouse artifact, whose host may block Wasm | quantized, reordered | `KHR_mesh_quantization` |
| `godot` | the Godot test scene | full precision | none |

All three weld, deduplicate and prune. Textures, when an asset has them, are re-encoded to WebP (Godot
4 reads WebP; KTX2 is held, see below). The trawler: web 52 KB, embed 70 KB, godot 136 KB.

## Loading in Three.js

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import manifest from '@career-os/assets/manifest.json';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const url = `/models/${manifest.assets.trawler.exports.web.file.split('/').pop()}`;
const gltf = await loader.loadAsync(url);
```

Do not call `MeshoptDecoder.useWorkers()`: the site's security policy allows Wasm compilation on the
main thread (`'wasm-unsafe-eval'`) but no workers (`worker-src 'none'`). The Worker serves
`apps/web/public/models/` as static assets, with its headers, because `runWorkerFirst` is on
(`apps/web/cloudflare.config.ts`). The import needs `@career-os/assets` as a workspace dependency of
the app that loads it.

## Why these tools

Each stage uses the best free or open-source tool we found in the December 2026 survey
(`docs/studio/toolchain.md`, PR #582).

| Stage | Tool | Why |
| --- | --- | --- |
| Author and export | Blender, headless (`blender -b -P`) | Reference glTF exporter, scriptable, free. One exporter for both engines. On the Mac, Baku drives it for agents. |
| Optimize | glTF Transform 4 | The standard glTF processing library; every step is a plain function we can test. |
| Mesh compression | meshoptimizer (`EXT_meshopt_compression`) + quantization | Smaller than Draco after gzip, decodes faster, and its decoder ships with Three.js. Draco needs a separate decoder and gains nothing here. |
| Textures | WebP via sharp | Godot 4 and Three.js both read it. |
| GPU textures | KTX2 / Basis (KTX-Software), held | Three's KTX2 loader needs `worker-src blob:`. Worth it once decoded textures pass about 30 MB. |
| Delivery | Worker static assets | Free, same origin, up to 25 MiB a file. R2 only for masters and bigger files. |
| Storage | R2 via the `cf` CLI | No egress fees; uses the machine's own login, so no key lives in the repo. |
| Checks | `node --test`, Three.js r187 `GLTFLoader` | Every export is loaded the way the game loads it, in CI. |

## CI

The `assets` job runs `verify` and the tests when this package, an app's model folder or `godot/`
changes. It needs no secrets: masters are never in git, so only the machine that built them can upload
them. If an export or copy drifts from the manifest, CI names the file and the command that fixes it.

Copies for apps that aren't on `main` yet (`apps/wheelhouse`, `godot/`) are skipped until that app
lands; after that, `pnpm assets sync` writes them and CI checks them.
