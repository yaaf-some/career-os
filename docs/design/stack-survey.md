# Stack survey: renderer, art tools, Cloudflare free tier

Researched 2026-12-14 from web search summaries and page fetches. Numbers change: re-read the linked
source before a ticket relies on one. Lines marked _(inference)_ are judgment, not a cited fact. The
earlier study of rendering on iOS Safari is `waterline-stack-research.md`.

## Renderer for a 2.5D world

| Option | For | Against |
|---|---|---|
| three.js | A real camera, depth, fog and custom shaders; `WebGPURenderer` falls back to WebGL 2 | About 172 KB brotli for a minimal app; TSL and WebGPU APIs have changed in most releases since r181 |
| PixiJS v8 | Built for 2D batching | Depth and light have to be faked; its docs call WebGPU experimental and advise WebGL for production |
| OGL | Small; used by award-winning illustrated sites | Everything is hand-written |
| Canvas 2D + SVG (now) | Already built, small, accessible | No shaders; filters and large layers are the iOS Safari bottleneck |

- Safari 26 ships WebGPU on iOS 26. WebKit's tracker holds individual crash and leak reports, so the
  WebGL 2 path needs the same testing.
- `WebGPURenderer` does not run `ShaderMaterial`, `RawShaderMaterial`, `onBeforeCompile` or
  `EffectComposer` passes; effects are written in TSL.
- Current JavaScript budget (`apps/web/scripts/budget.mjs`, gzip): 160 KB first load, 420 KB per lazy
  chunk. A lazily loaded renderer fits _(inference)_.

**Recommendation _(inference)_:** three.js with `WebGPURenderer` and TSL, pinned to one release, loaded
lazily. React and the DOM stay for pages, forms and accessibility. Prove it with one scene on the
owner's iPhone before building the rest.

Sources: [three.js WebGPURenderer manual](https://threejs.org/manual/en/webgpurenderer.html),
[WebGPU/WebGL benchmarks](https://github.com/endel/webgpu-webgl-benchmarks),
[PixiJS renderers](https://pixijs.com/8.x/guides/components/renderers),
[Safari 26 release notes](https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes).

## Art: Nano Banana 3 with Google AI Pro

- Released 2026-12-08. Native transparent backgrounds; through the API, splitting an image into 3 to 6
  full-canvas layers, and editable layered SVG. Layers map directly onto parallax planes _(inference)_.
- The Gemini app can save a custom style from reference images.
- API: no free tier. $0.0336 per 1K image, half that in batch. Outputs carry SynthID and C2PA marks.
- Google AI Pro adds higher limits in the Gemini app, AI Studio and Antigravity, and $10 a month of
  developer and Cloud credits: about 297 1K images, if the credits cover Gemini API calls (not yet
  checked). Using the API means a billing account and a key, both owner steps.
- Not stated on the pages read: usage rights for outputs, and image limits per plan.

Sources: [model page](https://aistudio.google.com/docs/models/gemini-nano-banana-3),
[launch post](https://blog.google/innovation-and-ai/products/gemini-app/nano-banana-3-gemini-app/),
[subscriptions](https://gemini.google/subscriptions/),
[developer program benefits](https://developers.google.com/profile/help/benefits).

## Other art and sound tools (none connected)

From third-party pages and vendor docs found by search; check the vendor's terms before using any output.

| Tool | Fit | Catch |
|---|---|---|
| [Recraft](https://www.recraft.ai/docs/mcp-reference/remote-server) (hosted MCP) | Saved styles from reference images; SVG output suits flat art | Free-plan images are public and remain Recraft's; paid from about $10–12 a month |
| Scenario (hosted MCP) | Trains a model on a game's own art style | Free plan is for personal and evaluation use; style training is on a plan reported at $45 a month |
| [fal](https://github.com/fal-ai/fal-mcp) (MCP) | Many image, video and audio models | Pay per use; consistency is up to the model chosen |
| [ElevenLabs or Stable Audio](https://github.com/zavora-ai/mcp-sfxgen) (MCP) | Sound effects and ambience | Free ElevenLabs output is not for commercial use |
| Adobe for creativity (Claude Code plugin) | Editing and cleaning up images | Cost and output rights not checked |

Already on the account but off for this project (`/mcp`): Wonder (image and SVG generation,
vectorizing), Canva, Framer. Workers AI FLUX models work today from the existing token, out of the same
10,000 Neurons a day that job reading uses: enough for a draft, not an asset set.

## Cloudflare free tier: what this design can use

| Product | Free allowance | Use here _(inference)_ |
|---|---|---|
| Static assets | Requests free and unlimited | The public Demo, and art delivery |
| Workers | 100,000 requests a day, 10 ms CPU | API (in use) |
| D1 | 5M rows read, 100k written a day, 5 GB | Data (in use) |
| Workers AI | 10,000 Neurons a day | Reading postings (in use) |
| AI Gateway | Caching, rate limits, analytics free; Guardrails billed as Workers AI use | Visible AI guardrails and an audit trail |
| R2 | 10 GB | Art sources and large assets |
| Durable Objects (SQLite) | 100k requests a day, 5 GB | Nothing yet |
| Queues | 10,000 operations a day | Nothing yet |
| Workflows | 3,000 steps a day | The read-and-score pipeline, if it needs retries |

A product is added only for a job it does; "Nothing yet" is a valid answer.

Sources: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/),
[AI Gateway pricing](https://developers.cloudflare.com/ai-gateway/reference/pricing/),
[Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/),
`docs/costs.md`.
