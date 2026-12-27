# WaterLine assets

One place for every 3D model the game uses. Sources live here or in R2, Blender exports each model
once, and one optimizer makes the single file the game ships. The manifest records exactly which bytes
that is (`ADR-051`).

## Layout

```
packages/assets/
  manifest.json          every asset: version, source, masters in R2, its export, where the app copy goes
  src/<id>/              small text sources (a Blender builder .py)
  exports/<id>/          the game-ready GLB, named <id>.<sha256 first 12>.glb
  blender/export_gltf.py headless Blender: .blend or builder .py -> raw GLB
  scripts/               the `pnpm assets` CLI, the optimizer, the checks
  test/                  manifest drift checks; every export loads in Three.js r187
  .work/                 ignored: raw exports, and r2/, the local mirror of what goes to R2
```

R2 bucket `waterline-assets` holds what is too big or too raw for git:

```
sources/<id>/v<N>/<file>        .blend files, sculpts, full-size textures (masters)
exports/<id>/<id>.<hash>.glb    exports over repoMaxBytes (1 MiB)
```

A name with a content hash never changes meaning, so it can be cached forever. A new export gets a new
name; `pnpm assets sync` removes the old copy from the app.

## Add or change an asset

Run from the repo root, on a machine with Blender (`brew install --cask blender` on the Mac):

1. `pnpm assets add lighthouse --source path/to/lighthouse.blend --title "Bellwatch lighthouse"`
   (a builder `.py` is copied into `src/lighthouse/`; a `.blend` is staged as a master for R2)
2. `pnpm assets build lighthouse` exports, optimizes, writes `exports/` and the manifest, and copies the
   file to `apps/web/public/models/`. A changed source bumps the version.
3. `pnpm assets upload lighthouse` sends masters and big exports to R2 with your own `cf login`.
4. `pnpm assets verify`, then commit `manifest.json`, `src/`, `exports/` and the app copy together.

`pnpm assets list` shows versions and sizes. `pnpm assets fetch <id>` pulls masters back from R2 on a
new machine. `--raw file.glb` skips Blender when a raw export already exists.

For a shoreline whose shared vertices must coincide, use
`pnpm assets build <id> --raw <file.glb> --lock-positions`. This is opt-in and recorded as
`built.lockPositions` in the manifest, so later builds of that asset retain Float32 POSITION
with lossless Meshopt compression. Normals remain normalized Int16; the usual optimizer is
unchanged for other assets. The lock requires raw static triangle meshes with Float32 positions
and finite, approximately unit normals, not previously quantized exports, skins or morph targets.
Invalid vertex counts and triangle indices fail before optimization. Use a separate shoreline
asset from normally quantized props. This preserves coordinates, not placement correctness:
verify decoded shared world-space edges, file budgets and rendered seams before using it.

## The export

One file per model, built for the Three.js game: deduplicated, welded, pruned, reordered, quantized
(`KHR_mesh_quantization`) and meshopt-compressed (`EXT_meshopt_compression`). Textures, when a model has
them, become WebP at up to 2048 px. Named empties survive pruning (`keepLeaves`): they are the
attachment points the game reads. The trawler (v2) goes from about 550 KB raw to 115 KB.

Pruning keeps nodes that carry extras, so a model can mark spots the game needs (a lamp, a chimney top,
a wheel axle) with an empty that has the custom property `waterline_anchor`; `blender/waterline_kit.py`
does this for its `anchor()` calls. Shared helpers and the palette for painted models live in
`blender/waterline_kit.py`; the look rules are in `docs/design/model-style.md`. A kit (like
`millhaven`) exports one top-level node per piece, and the game places pieces from a layout file.

If another engine is ever chosen, it gets a one-off decompress step then; the raw Blender export stays
plain glTF.
### Trawler (design A, S5-08, #554)

`src/trawler/trawler.studio.mjs` models the harbour boat the owner picked from three designs, after the
steam trawler painting (`apps/wheelhouse/source/trawler/v1/trawler-painting.png`), on the studio path
(Sculta geometry, see `docs/studio/asset-pipeline.md`), for a painted look rather than CG:

- Flat-shaded low poly; no metal, no gloss, no textures. The hull, deck and bulwark are one lofted solid
  (`loftX`) painted by a colour field (dark strakes, rust runs, weed at the waterline, plank deck lanes);
  the roof, cabins and funnel use fields too, everything else a palette colour with jitter.
- Colour (`COLOR_0`) carries a painted value and ray-cast ambient occlusion in alpha. `finishOptions`
  ship no normals and snap colour to a 48-step ramp, so faces share vertices and the file compresses
  well; the game rebuilds flat normals on load.
- Pieces: `trawler` (material `paint` and the window `glow`) and `lantern`, built around its own origin
  at the bow lamp's hang point (an empty with the mesh on a child, which the game swings).
- Empties: `lantern` (swing pivot), `smoke` (chimney mouth), `pennant` (mast top), `line_tip` (derrick
  end, where the fishing line starts).
- The contact check runs on every build: every primitive touches the rest of the boat.

Build: `scripts/assets/build.sh trawler` (or `pnpm assets build trawler`) with Sculta and Hullyeah on the PATH
or in `SCULTA` and `HULLYEAH`.

## Loading in Three.js

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import manifest from '@career-os/assets/manifest.json';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const url = `/models/${manifest.assets.trawler.export.file.split('/').pop()}`;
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
| Author and export | Blender, headless (`blender -b -P`, or the `bpy` 5.3 wheel) | Reference glTF exporter, scriptable, free. On the Mac, Baku drives it for agents. |
| Look | Cycles CPU ambient-occlusion bake into vertex colours | Painted, texture-free shading that costs nothing at runtime. |
| Optimize | glTF Transform 4 | The standard glTF processing library; every step is a plain function we can test. |
| Mesh compression | meshoptimizer (`EXT_meshopt_compression`) + quantization | Smaller than Draco after gzip, decodes faster, and its decoder ships with Three.js. |
| Textures | WebP via sharp | Small, and the browser decodes it with no extra code. |
| GPU textures | KTX2 / Basis (KTX-Software), held | Three's KTX2 loader needs `worker-src blob:`. Worth it once decoded textures pass about 30 MB. |
| Delivery | Worker static assets | Free, same origin, up to 25 MiB a file. R2 only for masters and bigger files. |
| Storage | R2 via the `cf` CLI | No egress fees; uses the machine's own login, so no key lives in the repo. |
| Checks | `node --test`, Three.js r187 `GLTFLoader` | Every export is loaded the way the game loads it, in CI. |

## CI

The `assets` job runs `verify` and the tests when this package or `apps/web/public/models/` changes. It
needs no secrets: masters are never in git, so only the machine that built them can upload them. If an
export or the app copy drifts from the manifest, CI names the file and the command that fixes it.

## Linked Blender Projects pilot (S12-02, #770)

This is an opt-in authoring path, not a replacement for the game manifest or a
promotion of the provisional harbor models. Keep editable masters and approved
concept plates outside Git. One author owns each library file (vessel, wharf,
interaction, location, lighting); shots link immutable, reviewed versions.
Blender Projects does not merge binary files or approve textures, art, or physics.

A private root contains `.blender_project/project.toml`, `assets/`,
`shots/`, `color/`, optional `references/` and `dependencies/`, and optional
`harbor.json`. `dependencies/asset-semantics.json` pins asset-local anchors,
piece names and source animation track/frame metadata; review it against the
actual library version (see `studio/projects/semantics.example.json`). The owner
supplies the declaration, listing library IDs, owner roles, source-relative
files and collection names; each shot lists its expected
linked collections. See `studio/projects/declaration.example.json`. Seal then
review the lock digest; opening a changed lock is not prior approval.

```sh
P=packages/assets/studio/projects
node "$P/project-lock.mjs" seal "$PROJECT_ROOT" "$DECLARATION"
node "$P/project-lock.mjs" verify "$PROJECT_ROOT" "$REVIEWED_LOCK_SHA256"
```

Use the pinned Blender 5.3.1 build with a new private home/temp/user-resources
directory; never use author-provided scripts or automatic execution. Run from
the repository root against the same trusted, quiescent snapshot:

```sh
env -i PATH=/usr/bin:/bin HOME="$PRIVATE_HOME" TMPDIR="$PRIVATE_TMP" \
  BLENDER_USER_RESOURCES="$PRIVATE_BLENDER" "$BLENDER" -b --factory-startup \
  --disable-autoexec --offline-mode --python-exit-code 1 \
  --python "$P/project-inspect.py" -- inspect "$PROJECT_ROOT" "$REVIEWED_LOCK_SHA256" berth
```

This checks relative library links and actual instances, packed texture
dependencies, asset-local anchors, linked animation source tracks,
project-owned OCIO and rooted output. Animation export/runtime validation
remains a separate gate. Source numerics follow
the existing game-unit Z-up/+X-forward convention (not literal metres).
The lock likewise covers concept references and complete OCIO tree bytes.
It rejects missing, extra, unowned, changed and symlinked source files.
Repeat for each shot. Record exact lock/toolchain and receipts; the lock is
not a sandbox or signature, and assumes no concurrent mutation.

The wharf has a fixed donor/stock export recipe: use the same Blender command
with `-- wharf-donor "$PROJECT_ROOT" "$REVIEWED_LOCK_SHA256" wharf "$RAW_GLB"`.
Then run:

```sh
node "$P/normalize-wharf-cli.mjs" "$RAW_GLB" "$REVIEWED_DONOR_SHA256" "$PRIVATE_CANDIDATE_GLB"
```

This retains the nine existing dynamic state roots from the exact committed
stock, replaces only the fourteen authored roots, verifies seven anchors and
decoded dynamic geometry, strips only the erroneous diffuse-as-normal alias,
and uses an explicit high-compression 768px atlas profile. The existing
350,000-byte model budget is enforced and default optimizer behavior is unchanged.
Outputs are fresh private files outside the repository. The old direct Blender
roundtrip altered dynamic geometry and exceeded budget; it is not an accepted
alternative. Neither this recipe nor a passing decoder check approves the
candidate for publication. Art, collision, animation, texture, native-renderer
and device checks remain separate. Additional authored export recipes require
the same deterministic and deliberate-breakage evidence.
