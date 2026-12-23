# WaterLine studio toolchain map

Baseline survey, 2026-12-20. One recommended tool per job, judged for iPhone Safari first and for free or open-source use. Re-check each row in the weekly frontier scan; this file records the decision, not the news.

Ratings: **Adopt** (switch or keep now), **Benchmark** (try against the current tool on a real task before switching), **Watch** (track, no work yet), **Defer** (not for this studio now).

Read-only survey: no Cloudflare resource, repo setting or device was changed.

## Status, 2026-12-22

The tables and lists below are the 20 December baseline. Since then:

| Switch-now item | State |
|---|---|
| 1. Agent model routing | Done: `.claude/agents/Explore.md` uses Haiku; `.claude/settings.json` sets Sonnet and three concurrent subagents |
| 2. PR review on Codex | Owner's switch, roadmap task S0-02 |
| 3. meshopt for web models | Done: CSP and asset pipeline, [ADR-051](../adr/ADR-051-asset-pipeline.md) |
| 4. Models as Worker static assets | Done: `apps/web/public/models/` |
| 5. Local music and texture tools | Not checked from the repo; wear textures came from CC0 scans ([wear-textures.md](wear-textures.md)) |
| 6. Antigravity CLI | Not checked from the repo |

Correction to the Cloudflare table's "Docs fix" row: `docs/costs.md` needs no change. D1 on Workers Free allows 5 GB of storage per account and 500 MB per database ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)).

## Switch now

1. **Agent model routing.** Claude Code 2.1.280 made Opus the Pro default, and subagents inherit it. Add `.claude/agents/Explore.md` with `model: haiku`, keep Sonnet as the session default in `/config`, and set `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS=3`.
2. **PR review off Claude.** Turn on Codex automatic code review for this repo (included in ChatGPT Plus). Claude keeps writing code; Codex reviews it from a separate quota.
3. **meshopt for web models.** Add `'wasm-unsafe-eval'` to `script-src`, then ship web GLBs with `EXT_meshopt_compression` plus quantization. Godot keeps plain GLB geometry (see Asset compression).
4. **Models as Worker static assets.** Static asset requests are free and unlimited on Workers Free (files up to 25 MiB). Keep R2 for originals, large files and anything over that limit.
5. **Local music and texture tools on the Mac.** ACE-Step 1.5 for music beds; Comfy Tatami to turn a painted plate into PBR maps for lived-in textures.
6. **Antigravity CLI instead of Gemini CLI.** Gemini CLI stopped serving individual accounts on 2026-06-18. Use Antigravity's free tier for second-opinion research and scans.

## Engines and rendering

| Job | Current | Best free / OSS option | Rating | Why | Source |
|---|---|---|---|---|---|
| Web renderer | Three.js 0.187 (WebGPU + TSL, WebGL2 fallback) | Stay on Three.js 0.187 | Adopt | Already the newest release; r184–r187 made TSL compile about 3x faster and `compileAsync` non-blocking. WebGPU ships in Safari 26 on iOS. | [three.js releases](https://github.com/mrdoob/three.js/releases), [web.dev](https://web.dev/blog/webgpu-supported-major-browsers) |
| Second engine | Godot 4.8 web test | Godot 4.8 with a custom slim template | Benchmark | Full editor-grade engine, but the stock web build is about 20x the Three.js bay (see Godot web size). | [Godot size guide](https://docs.godotengine.org/en/4.8/engine_details/development/compiling/optimizing_for_size.html) |
| Alternative web engines | none | PlayCanvas 2.25, Babylon.js 9 | Watch | Both strong on WebGPU and splats; no gain big enough to justify a third rewrite. | [PlayCanvas forum](https://forum.playcanvas.com/t/engine-v2-20-0/42387), [Babylon 9](https://blogs.windows.com/blog/2026/03/26/announcing-babylon-js-9-0/) |
| Gaussian splats | none | Spark 2.4 / Spark Radix (MIT, WebGPU on Three.js) | Watch | Photo-real scanned scenery in the Three.js renderer; Radix is version 0.0.1. | [Radiance Fields](https://radiancefields.com/spark-radix-brings-webgpu-splat-rendering-to-threejs) |
| glTF processing | gltf-transform, quantization + WebP | gltf-transform 4.5 + meshoptimizer 1.3 | Adopt | One CLI for prune, quantize, meshopt and textures; engine-neutral. | [gltf-transform](https://gltf-transform.dev) |
| Native iPhone | none (late experiment) | Godot iOS export with a free Apple ID | Defer | Web first; free provisioning lasts 7 days per install. | owner decision 2026-12-20 |

## Asset compression (web and Godot)

**CSP change.** `apps/worker/src/csp.ts` has `script-src 'self'` and `worker-src 'none'`.

- meshopt: three's `meshopt_decoder.module.js` compiles Wasm on the main thread unless `useWorkers()` is called. It needs only `script-src 'self' 'wasm-unsafe-eval'`. That keyword permits WebAssembly compilation and nothing else; it does not allow JavaScript `eval`. iOS Safari supports it from 16. Don't call `useWorkers()`.
- KTX2: `KTX2Loader` always starts a worker from a `blob:` URL and loads the Basis transcoder Wasm. It needs `'wasm-unsafe-eval'` plus `worker-src 'self' blob:`, with the transcoder self-hosted under `/` so `connect-src 'self'` still holds.
- Either change amends ADR-049/ADR-050 and must pass e2e under the same CSP (the suite fails on any CSP violation).

**Worth it on iPhone Safari?**

- meshopt + quantization: **Adopt.** Smaller downloads for every mesh, a small decoder, no worker.
- KTX2: **Benchmark later.** Its gain is GPU memory, not download size: a 2048² RGBA texture with mips takes about 22 MB decoded but about 6 MB as a block-compressed GPU format (ASTC or ETC2). With a few small props, WebP is fine. Measure memory on the iPhone once textures pass about 30 MB decoded, then switch textures (UASTC for normals, ETC1S for colour).

**What Godot 4.8 imports.** Godot's glTF importer reads `KHR_texture_basisu` (KTX2) and `EXT_texture_webp` textures. It does not read `EXT_meshopt_compression`, Draco or `KHR_mesh_quantization`. So the Godot export stays plain GLB geometry with WebP or KTX2 textures, built from the same source by a second gltf-transform pass. Source: `modules/gltf` in [godotengine/godot](https://github.com/godotengine/godot/tree/master/modules/gltf).

## Godot web size against Three.js

| | Three.js bay | Godot 4.8 stock web template |
|---|---|---|
| Download (compressed) | about 0.33 MB | about 6.7 MB |
| Largest file | well under limits | main `.wasm` 30.5 MB unpacked, over the 25 MiB Workers static asset limit |
| Threads | n/a | single-threaded export (the only safe choice on iOS) |

If Godot stays, slim it in this order:

1. Custom export template: `scons platform=web target=template_release optimize=size_extra lto=full build_profile=waterline.gdbuild`. Make the profile with the engine compilation configuration editor ("Detect from project").
2. Turn off what the bay doesn't use: `disable_physics_2d=yes`, `disable_advanced_gui=yes`, `module_text_server_adv_enabled=no module_text_server_fb_enabled=yes`, unused importers (fbx, csg, gridmap, navigation, webrtc, websocket, openxr, webxr, theora, mp3), and Jolt if Godot physics 3D is enough.
3. Compatibility renderer only, single-threaded, no GDExtension.
4. Precompress with Brotli and check the unpacked `.wasm` is under 25 MiB. If it still isn't, host the `.wasm` in R2 (5 GB per object) behind the same origin.

Godot web also needs `'wasm-unsafe-eval'`, so the CSP change above serves both engines. The guide gives no exact sizes for a slim 3D template; measure it in the Godot test before deciding. Recommendation: keep Three.js as the shipping web engine unless a slim Godot build lands under about 3 MB compressed and runs well on the iPhone.

## Art and 3D

| Job | Current | Best free / OSS option | Rating | Why | Source |
|---|---|---|---|---|---|
| Concept and key art | Codex image gen (rated excellent), Nano Banana 3 | Keep both | Adopt | Owner rates the output excellent. Codex images cost 3–5x a normal turn against Plus limits, so batch requests. | [ChatGPT pricing](https://learn.chatgpt.com/docs/pricing) |
| Local image fallback | none | FLUX.2 klein 4B via mflux (MLX, Mac) | Benchmark | Free and offline on the Mac mini when Plus limits run out; FLUX 3 Klein (Oct 2026) still needs NVIDIA. | [mlx-community/FLUX.2-klein-4B](https://huggingface.co/mlx-community/FLUX.2-klein-4B) |
| PBR textures from paintings | hand work in Blender | Comfy Tatami (Apache-2.0) | Benchmark | One image to base colour, normal, height, roughness and AO; runs in ComfyUI on the Mac. | [Comfy blog](https://blog.comfy.org/p/comfy-tatami-open-weight-pbr-material) |
| Image to 3D | Blender by hand | TRELLIS.2 (MIT) | Watch | Best open model, but needs a 24 GB NVIDIA GPU; nothing comparable runs on the Mac. Hunyuan3D licence excludes some regions. | [3D generation timeline](https://app.cinevva.com/guides/ai-3d-model-generation-timeline-2026) |
| Motion and video | Kling | Keep Kling | Adopt | Open video models (Wan 2.2, LTX-2.5) need 24–32 GB NVIDIA. | [LTX overview](https://ltx.io/blog/best-open-source-video-generation-models) |
| Blender automation | Blender 5.3 + Baku | Plain `blender -b` renders (`pnpm assets preview`) | Adopt | The Blender Lab MCP add-on was trialled in a cloud session on 2026-12-23 and not adopted: its screenshot tools returned black on a virtual display, and rendering after each step in background Blender gave the same benefit with no open port and no unguarded server. | [blender.org](https://www.blender.org/lab/mcp-server/) |
| Background removal | rembg | Keep rembg | Adopt | Free, local, good enough. | — |

## Cloudflare (free plan)

| Job | Current | Best free option | Rating | Why | Source |
|---|---|---|---|---|---|
| App hosting | Workers | Keep Workers | Adopt | 100k requests a day, 10 ms CPU; static asset requests are free and unlimited. | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) |
| 3D and art delivery | R2 `waterline-assets` | Worker static assets for files ≤ 25 MiB, R2 for the rest | Adopt | Free unlimited requests, same origin (no CSP or CORS change). R2 storage price rises to $0.0185/GB-month on 2027-01-01 after the 10 GB free tier. | [R2 pricing changelog](https://developers.cloudflare.com/changelog/) |
| Live state, presence | none | Durable Objects (SQLite, free tier) | Watch | WebSocket hibernation fits a future shared harbour; free tier covers 100k requests a day. | [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) |
| In-app AI | none | Workers AI free models (glm-4.7-flash, gemma-4-26b) | Watch | 10,000 Neurons a day free; the larger models moved to paid on 2026-07-28. | [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) |
| CLI | cf 1.1.0, wrangler | cf 1.2.0 | Adopt | Minor update; pin bump goes in the next repo job. | [npm cf](https://www.npmjs.com/package/cf) |
| Docs fix | — | — | — | `docs/costs.md` lists D1 Free as 5 GB; it is 500 MB. | [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) |

## Agents and model routing

| Job | Current | Best free / cheap option | Rating | Why | Source |
|---|---|---|---|---|---|
| Coding agent | Claude Code (Pro) | Claude Code, Sonnet by default, Haiku for Explore | Adopt | Pro defaults to Opus since 2.1.280, which spends quota fastest; a project `Explore` agent with `model: haiku` overrides the built-in one. | [Subagents](https://code.claude.com/docs/en/sub-agents), [model guide](https://support.claude.com/en/articles/14552983) |
| Code review | Claude | Codex automatic code review | Adopt | Included in Plus, separate from Claude's quota; a second model catches different bugs. Non-Claude beats the default here. | [ChatGPT pricing](https://learn.chatgpt.com/docs/pricing) |
| Mechanical edits, bulk renames | Claude | Codex with GPT-6 Luna | Adopt | Roughly 350–3000 Luna messages per 5 hours on Plus against far fewer Opus turns. Non-Claude beats the default here. | [ChatGPT pricing](https://learn.chatgpt.com/docs/pricing) |
| Research second opinion | none (Gemini CLI planned) | Antigravity CLI, free plan | Adopt | Replaced Gemini CLI for individuals; free weekly quota, tight in practice. | [Google Developers Blog](https://developers.googleblog.com/en/an-important-update-transitioning-gemini-cli-to-antigravity-cli/) |
| Open agent + free models | none | OpenCode 1.19 + OpenRouter free models | Watch | Useful if both paid plans run dry; quality varies by model. | [opencode.ai](https://opencode.ai) |

## Design, UI, sound and world-building

| Job | Current | Best free / OSS option | Rating | Why | Source |
|---|---|---|---|---|---|
| UI design and tokens | none | Penpot 2.20 (MCP server, design tokens API) | Benchmark | Open source, agents can read and edit design files and tokens. | [Penpot](https://penpot.app) |
| Music | none | ACE-Step 1.5 (MIT, MLX on Mac) | Adopt | Full tracks in seconds, under 4 GB of memory, runs on the Mac mini. | [ACE-Step 1.5](https://github.com/ACE-Step/ACE-Step-1.5) |
| Sound effects | procedural Web Audio (ADR-049) | Keep procedural; Stable Audio Open Small for one-offs | Benchmark | Procedural keeps the bundle tiny; the small model makes clips up to 11 s on a CPU. Check the Stability Community Licence before shipping a clip. | [Stability AI](https://stability.ai/news) |
| World and lore | Field Notes, wheelhouse artifact | Keep; a Claude Doc for the lore bible if it grows | Adopt | Already the agreed home. | — |
