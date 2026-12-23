# WaterLine Studio Playbook

Status: draft for Yaaf's review, written 2026-12-20. Nothing in this file is approved policy until Yaaf says so. Its publishing and merge rules are out of date: follow [OPERATING-MODEL.md](OPERATING-MODEL.md).

## Scope and rules

This playbook covers how the WaterLine browser game (`apps/web/src/app/world/`) gets built, checked and shipped by Yaaf plus AI agents.

- **Art is out of scope.** The Field Notes and the concept art are final (`docs/design/art-style.md`, Bay at Dusk). Nothing here proposes visual changes.
- **No merge, auto-merge or deploy by an agent.** Nothing is pushed without Yaaf's approval of the exact candidate (a specific commit SHA, see section 5).
- **Evidence labels.** Every external claim carries a source and the date it was read. "Fetched 2026-12-20" means the page was read in this research pass. A claim marked *inference* is mine, not a source's. Anything I could not find is listed under "Not found".
- The draft notes file the task mentioned (`/mnt/project-files/studio-playbook/cloud-draft-notes.md`) is not reachable from this machine, so it was ignored.

Status words: **adopt** (use now), **trial** (try on one task, measure), **watch** (not yet), **avoid** (do not use for this repo).

---

## 1. Tech radar: rendering on iPhone

### What the repo does today

Facts from `apps/web/src/app/world/CONTEXT.md` and `package.json`:

- Three.js `0.187.0` pinned, `three/webgpu` `WebGPURenderer` with a WebGL 2 fallback, TSL shaders. All `three` imports stay under `stage/`.
- Canvas MSAA off, render-pipeline MSAA `samples: 4` desktop / `2` mobile, half-resolution bloom, FXAA wherever there is no MSAA, phones included.
- Thermal DRS in `engine/drs.ts`: 30-frame rolling window, steps DPR `2.0 → 1.5 → 1.25 → 1.0`.
- Animation loop pauses on `document.hidden`. Screen Wake Lock in use.
- GPU compute for the wake/sonar field and 320 fish on WebGPU, CPU or `DataTexture` fallback on WebGL 2.
- Perf target p95 ≤ 33.4 ms on iPhone 17, iPhone 16 Pro, iPad Pro M1, Pixel 10, Mac M2, with a 10-minute `?debug` capture protocol. The doc says desktop screenshots do not establish device performance.
- Bundle gates in `scripts/budget.mjs` (first load JS 160 KB gzip, lazy chunk 420 KB, model asset 350 KB raw, models total 2000 KB raw).

### Radar

| Item | Verdict | Why, tied to this repo | Source (date read) |
|---|---|---|---|
| WebGPU as the primary backend on iOS | **adopt** (already) | Safari 26.0 shipped WebGPU on macOS, iOS, iPadOS and visionOS; WebKit says it "supersedes WebGL ... and is preferred for new sites". Three.js is named as working. The repo's auto-select with a WebGL 2 fallback matches this. | [WebKit: Safari 26.0 features](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/) (post dated 2025-09-15, read 2026-12-20); [WWDC25 beta post](https://webkit.org/blog/16993/news-from-wwdc25-web-technology-coming-this-fall-in-safari-26-beta/) (2025-06-09, read 2026-12-20) |
| WebGL 2 fallback path | **adopt** | Keep. Devices that fail the adapter probe, and `?renderer=webgl`, still need a clean path. Compute features already have CPU fallbacks. | Repo `CONTEXT.md`; no WebKit source says the fallback can go |
| GPU compute (wake field, boids) | **adopt** | WebKit lists compute shaders as the main thing WebGPU adds over WebGL. Already used. Keep every compute feature paired with a fallback. | WebKit Safari 26.0 post (read 2026-12-20) |
| Dynamic resolution (DRS) + DPR ceiling of 2 | **adopt**, then **trial** a tuning pass | Right idea. No Apple source gives a recommended DPR or a throttling rule, so thresholds must come from device captures, not from docs. Trial: log which DRS step each capture ends on. | Not found in Apple docs (see end of section); repo `drs.ts` |
| Frame pacing: `requestAnimationFrame`, `THREE.Timer` | **adopt** | Already in use. Safari 26.4 moved scroll-driven animations to the compositor thread, which helps HUD chrome stay smooth if the main thread is busy, but it does not change canvas pacing. | [WebKit: Safari 26.4 features](https://webkit.org/blog/17862/webkit-features-for-safari-26-4/) (2026-03-24, read 2026-12-20) |
| 120 Hz / ProMotion and Low Power Mode behaviour of rAF | **watch** | Nothing found from WebKit or Apple. The 33.4 ms p95 target (30 fps) already avoids depending on it. Measure on the real phone instead. | Not found |
| `devicePixelRatio` and page zoom (26.4 fix) | **watch** | WebKit fixed `devicePixelRatio` so zoom affects the main frame consistently with iframes. Re-check the canvas backing-store size under zoom on iOS 26.4+. | WebKit Safari 26.4 post (read 2026-12-20) |
| WebGPU depth-stencil / resolve attachments from `GPUTexture` (26.2) | **watch** | Could matter if the render pipeline's MSAA resolve ever moves off Three's built-in path. No change needed now. | [WebKit: Safari 26.2 features](https://webkit.org/blog/17640/webkit-features-for-safari-26-2/) (2025-12-12, read 2026-12-20) |
| HDR canvas / HDR images in WebGPU canvas (26.0) | **avoid** | The benchmark look is final, tone-mapped with ACES to sRGB. HDR output would change the picture. | WebKit Safari 26.0 post (read 2026-12-20) |
| WebXR with WebGPU (26.2, visionOS only) | **avoid** | Not a WaterLine target. | WebKit Safari 26.2 post (read 2026-12-20) |
| OffscreenCanvas / rendering in a Worker | **watch** | Not researched in this pass beyond a 26.4 note that Web Inspector can capture OffscreenCanvas in a Worker. No evidence yet that it helps `WebGPURenderer`. Do not start without a measured main-thread problem. | WebKit Safari 26.4 post, summarised section (read 2026-12-20) |
| Three.js upgrade past r187 | **watch** | `stage.test.ts` pins and bans specific r187 APIs on purpose. Upgrade only in its own PR with a `lookdev:snap` pass. r187 is shown as "Latest" on the releases page. | [three.js releases](https://github.com/mrdoob/three.js/releases) (read 2026-12-20; the page shows "30 Oct" without a year) |
| Playwright WebKit for regression runs | **adopt** for logic and layout, **avoid** as device evidence | Playwright says its WebKit "is derived from the latest WebKit main branch sources, often before these updates are incorporated into Apple Safari" and does not drive branded Safari. Good for e2e; not a substitute for an iPhone. | [Playwright browsers](https://playwright.dev/docs/browsers) (read 2026-12-20, no page date) |

### Cheap ways to get real-iPhone evidence

Ranked by cost to Yaaf.

1. **Remote Web Inspector over a cable (adopt).** On the iPhone: Settings, Safari, Advanced, turn on Web Inspector. On the Mac: Safari Settings, Advanced, "Show features for web developers". The phone then appears in Safari's Develop menu, and WebKit lists websites added to the Home Screen as inspectable. This gives Timelines, console and shader errors from the real device, including the installed PWA. Source: [WebKit, Enabling Web Inspector](https://webkit.org/web-inspector/enabling-web-inspector/) (last updated 2025-03-19, read 2026-12-20). Wireless debugging in Xcode is named on the same page as an alternative to the cable.
2. **The repo's own `?debug` capture (adopt).** The 10-minute protocol in `world/CONTEXT.md` already records backend, cold time to steering, p50/p95 intervals and resume latency. A Mac session cannot do this; a person with the phone can, in about 12 minutes. Compare automatic selection against `?debug&renderer=webgl`.
3. **Candidate build reachable from the phone (trial).** Two routes, both need Yaaf's approval of the exact candidate first:
   - Dev server on the Mac, opened from the phone over a private network. *Inference, not tested:* WebGPU is limited to secure contexts, so a plain `http://<LAN IP>` page may not expose `navigator.gpu`; an HTTPS tunnel avoids that. Test this once and record the result here.
   - A Cloudflare Version URL (`previewUrls: true` is already set in `cloudflare.config.ts`). Uploading a version changes live Cloudflare state, which `AGENTS.md` rules 5 and 6 reserve for explicit owner approval. Do not do this from a session without it.
4. **iOS Simulator (trial, low trust).** WebKit says remote inspection is always on for simulators. *Inference:* the simulator renders on the Mac's GPU, so it proves compatibility, not phone frame times. Never quote its numbers as device performance.
5. **Paid device clouds (not researched).** Skipped on purpose; revisit only if Yaaf loses easy access to a phone.

### Not found (do not treat as known)

WebKit and Apple pages I could read gave no WebGPU limits, no GPU memory or canvas size limits for iOS, no thermal-throttling or Low Power Mode rules, and no ProMotion guidance. The Safari 26.4 release notes page at developer.apple.com returned only its title to my fetch tool, so its WebGPU entries are unread. The three.js `WebGPURenderer` doc page returned 404, so Three's backend-selection rules were not confirmed from its docs. All of these should be settled by device captures, not assumed.

---

## 2. Cloudflare as a pillar

### How the repo uses Cloudflare

From `apps/web/cloudflare.config.ts`, `docs/costs.md`, `docs/status.md` and `apps/worker/CONTEXT.md`:

- One Worker, `career-os`, built with the **`cf` CLI** from `apps/web/cloudflare.config.ts` and the Cloudflare Vite plugin. There is no `wrangler.jsonc` in the live tree (`cf` is official, see below).
- **Workers static assets**, not Pages: `assets.notFoundHandling: 'single-page-application'`, `runWorkerFirst: true` so every asset request passes the Access JWT check.
- Custom domain only (`workersDev: false`), `previewUrls: true` for the deploy-time release-alias check (ADR-035).
- Bindings: `ASSETS`, `DB` (D1), `AI` (Workers AI), secrets for Access, text vars. Two crons: daily `0 6 * * *` and `*/15 * * * *`.
- `observability: { enabled: true, headSamplingRate: 1 }`.
- Plan: Workers Free. Cloudflare Access (free, one owner), AI Gateway, GitHub Actions deploys.
- No `_headers` file in `apps/web/public/`.

### Adopt, fix, optimize

All Cloudflare facts below were read 2026-12-20; dates in brackets are the `dateModified` shown on each page.

| # | Item | Verdict | Detail |
|---|---|---|---|
| 1 | Workers static assets instead of Pages | **adopt** (already) | Cloudflare's [Pages to Workers guide](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/) [2026-11-30] lists Gradual Deployments and Workers Logs as supported on Workers and not on Pages. I found no "deprecated" wording on it, so do not claim Pages is deprecated. Staying on Workers is right. |
| 2 | `cf` CLI and `cloudflare.config.ts` | **adopt** (already), note the gap | [cf overview](https://developers.cloudflare.com/cf/) [2026-12-09]: `cf` "is one command-line interface for the public Cloudflare API and for Workers projects", and uses `cloudflare.config.ts`. The same page says it runs the framework command, the Vite plugin or Wrangler depending on the project, so it is not a clean replacement everywhere. Pin the `cf` version (already `1.1.0`) and read its release notes before bumping. |
| 3 | `runWorkerFirst: true` | **optimize, but needs Yaaf** | Per [static assets billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), static asset requests are free and unlimited, but with `run_worker_first` each matching request invokes the Worker, counts against the Free 100,000 requests a day, and past the limit returns 429 instead of falling back to assets. One user makes this unlikely to bite, and the rule "every static asset verifies the Access JWT" is deliberate (`AGENTS.md` rule 7). The [binding docs](https://developers.cloudflare.com/workers/static-assets/binding/) [2026-11-30] allow an array with negative patterns (for example `["/api/*", "!/models/*"]`, at most 100 entries). Changing it is an Access-posture decision: **propose, do not implement.** |
| 4 | Cache headers for hashed assets | **fix, verify first** | Default asset header is `Cache-Control: public, max-age=0, must-revalidate` with an `ETag`. A `_headers` file can set `max-age=31556952, immutable` for fingerprinted files ([headers docs](https://developers.cloudflare.com/workers/static-assets/headers/) [2026-12-16]). The same page warns `_headers` rules "are not applied to responses generated by your Worker code" when `run_worker_first` is on. *Open question:* whether responses the Worker forwards from `env.ASSETS.fetch()` keep asset headers. Test on a local build before writing a `_headers` file. The payoff is faster repeat loads of the chunk and models on a phone. |
| 5 | Observability volume | **fix the cost note, trial lower sampling** | New [Cloudflare Observability pricing](https://developers.cloudflare.com/observability/pricing/) [2026-12-14] took effect 2026-12-01: Free gets 0.5 GB a day, 7 days retention, and "stops ingesting new data when you reach the daily limit". `headSamplingRate: 1` logs every request, including the 96 cron ticks a day. AI Gateway logs share the allowance (`docs/costs.md`). Keep 1 until usage is seen; if the daily cap is hit, lower sampling for successful requests rather than losing error logs. [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) [2026-12-16] documents `head_sampling_rate` (0 to 1) and `invocation_logs = false`. |
| 6 | D1 size limit in `docs/costs.md` | **fix (doc)** | `docs/costs.md` says "5 GB stored". [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) [2026-11-30] say 5 GB per account on Free, but **500 MB per database**, 10 databases, 50 queries per invocation. The per-database cap is the one that matters for a single DB. Follow-up for the owner of `docs/costs.md` (outside this task's file scope). |
| 7 | D1 read replication | **avoid** for now | [Docs](https://developers.cloudflare.com/d1/best-practices/read-replication/) [2026-12-08]: needs the Sessions API, writes still go to the primary, and the page does not state Free availability. One user, one region, no read pressure. |
| 8 | Cron triggers | **adopt** (already) | Free allows 5 Cron Triggers per account and 10 ms CPU per invocation ([limits](https://developers.cloudflare.com/workers/platform/limits/) [2026-12-17]). Two are used, leaving three. Changes can take up to 15 minutes to propagate. |
| 9 | Workers AI free allocation | **adopt** (already) | [Pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) [2026-12-14]: 10,000 Neurons a day free, past that operations fail on Free. Some models need a paid plan or prepaid gateway credit, so probe any new model first (matches the owner's standing rule). |
| 10 | Rate Limiting binding | **watch** | [Docs](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) [2026-11-12]: limits are "approximate and apply separately in each Cloudflare location", and the binding is not visible in the dashboard. The AI Gateway limit already covers the costly path. Not needed for a single-user game. |
| 11 | Workers Builds | **avoid** | Free: 3,000 build minutes a month, one concurrent build ([limits](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/) [2026-10-28]). The repo builds in GitHub Actions on a public repo, which costs nothing. Adding a second builder adds a second place for secrets. |
| 12 | Gradual deployments | **watch** | Supported on Workers ([docs](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/gradual-deployments/) [2026-11-30]); the page does not say whether Free can use them. Single user: a percentage rollout adds little. Rollback by tag (existing practice) is enough. |
| 13 | Version URLs for candidate testing | **trial, owner approval each time** | [Version URLs](https://developers.cloudflare.com/workers/configuration/previews/) [2026-12-16] are public unless protected with Access, and cannot be viewed with Workers Logs or `tail`. The repo already puts Access in front of the release alias. Uploading one is a live Cloudflare change, so it needs approval. |
| 14 | Large model files | **adopt** (already) | Static asset files are free and unlimited; Free allows 20,000 files and 25 MiB per file ([limits](https://developers.cloudflare.com/workers/platform/limits/) [2026-12-17]). The repo's 350 KB per model and 2 MB total budgets are far under. R2 is not needed. |

### Guardrails that stay as they are

`.claude/settings.json` denies `cf deploy*`, `cf workers secrets *`, `npx wrangler deploy`, `gh pr merge*`, `git push origin main*` and force pushes. Cloudflare live state is read-only for agents (`AGENTS.md` rule 6). Nothing in this section changes that.

---

## 3. Agent tooling

### Anthropic (Claude Code, SDK, subagents, skills, hooks)

Read 2026-12-20 from [code.claude.com/docs](https://code.claude.com/docs/en/sub-agents). The pages carry no publication dates; parts of the longer pages came back as summaries, flagged below.

| Feature | What the docs say | Applies to this repo | Verdict |
|---|---|---|---|
| Subagent `model` field | Accepts `sonnet`, `opus`, `haiku`, `fable`, a full ID or `inherit`. Order: per-call parameter, definition, `CLAUDE_CODE_SUBAGENT_MODEL`, parent model. ([sub-agents](https://code.claude.com/docs/en/sub-agents)) | No `.claude/agents/` folder exists yet. | **adopt** project agents for Scout, Builder, Reviewer (section 5) |
| Built-in `Explore` | "with a Claude subscription it runs on the Opus that the `opus` alias resolves to"; a project subagent named `Explore` overrides it, so "define one with `model: haiku`". | Broad searches on this large repo would otherwise spend Opus on grep work. | **adopt** a project `Explore` on Haiku (a new file under `.claude/agents/`; **not created here**, outside the allowed scope) |
| Subagent usage | "The subagent's own requests still draw on your usage" ([costs](https://code.claude.com/docs/en/costs)). | Subagents are not free parallelism on Pro. | Use sparingly |
| Skills | Project skills at `.claude/skills/<name>/SKILL.md`; cloud sessions "don't read `~/.claude/skills/`"; `context: fork` runs a skill in a forked subagent; `model` and `allowed-tools` in frontmatter ([skills](https://code.claude.com/docs/en/skills), partly summary). | `github-rest` and `handoff` already live in `.agents/skills/` and are symlinked into `.claude/skills/`. | **adopt**; add new studio skills there so cloud sessions get them |
| Hooks | `PreToolUse` can block (exit 2 or `permissionDecision: deny`). A hook `deny` holds even in bypass mode. The docs recommend `permissions.deny` for hard blocks because the hook `if` filter is best-effort, and note Claude can change files through Bash ([hooks guide](https://code.claude.com/docs/en/hooks-guide), partly summary). | `guard.sh` and `protected-paths.sh` plus `permissions.deny` already do both. | **adopt** (keep both layers); add a `SubagentStart`/`Stop` hook only if usage tracking needs it (**watch**) |
| Effort | Opus 5.5, Sonnet 5.5, Haiku 5.5 and Fable 5.2 default to `medium`; levels `low` to `max` ([model config](https://code.claude.com/docs/en/model-config), last ~4k characters unread). | Lower effort for mechanical work; raise it for shader or planning work. | **adopt** |
| Cost control | `/usage` shows attribution to skills, subagents, plugins and MCP servers; keep CLAUDE.md under 200 lines; `/clear` between unrelated tasks ([costs](https://code.claude.com/docs/en/costs)). | `AGENTS.md` is 43 lines. Check `/usage` weekly. | **adopt** |
| Cloud sessions | Available on Pro; "counts toward your plan's usage limits ... no separate charge for the cloud VM"; parallel tasks "consume more rate limits proportionately"; `claude --cloud` clones the remote at the current branch, "so push first" ([web docs](https://code.claude.com/docs/en/claude-code-on-the-web)). | The push-first rule collides with "nothing pushed without approval". See section 5. | **adopt** with the rule in section 5 |
| Agent SDK | Same tools and loop as Claude Code. "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits ... Use the API key authentication" ([SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)). | The owner's standing rule is API money as a last resort. Pro login cannot power an SDK app. | **avoid** for now |
| `AGENTS.md` in Claude Code | Not covered by any page I fetched. | The repo's `CLAUDE.md` imports `@AGENTS.md` and this session loaded it, so the repo setup works. | Keep; **watch** docs for native support |

### OpenAI / Codex

Read 2026-12-20. The `developers.openai.com/codex` URLs now redirect (HTTP 308) to `learn.chatgpt.com`; pages carry no dates. Several tails were read only as summaries.

| Feature | What the docs say | Applies here | Verdict |
|---|---|---|---|
| `AGENTS.md` | Walks from the Git root to the working directory, one file per directory, closer files win, default cap `project_doc_max_bytes` 32 KiB ([agents-md](https://learn.chatgpt.com/docs/agent-configuration/agents-md.md)). | The repo's `AGENTS.md` is the single source of truth and well under the cap. Deep `CONTEXT.md` files are routed by the table inside it. | **adopt** (already) |
| Skills | Codex scans `.agents/skills` from the working directory up to the repo root; a skill is a directory with `SKILL.md` containing `name` and `description` ([build-skills](https://learn.chatgpt.com/docs/build-skills.md)). | `.agents/skills/` is already the canonical location here. One skill folder serves both tools. | **adopt** |
| Subagents | Enabled by default; custom agents as TOML in `.codex/agents/`; they inherit the parent's sandbox and approvals; "Subagent workflows consume more tokens" ([subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents.md)). | There is an untracked `.codex/` folder in this checkout from another session. Do not touch it. | **watch** |
| Hooks and rules | Hooks (`PreToolUse` and others) in `hooks.json`; rules in Starlark with allow, prompt, forbidden; both "must be reviewed and trusted"; rules are experimental ([hooks](https://learn.chatgpt.com/docs/hooks.md), [rules](https://learn.chatgpt.com/docs/agent-configuration/rules.md)). | `.agents/hooks.json` already holds cross-agent lifecycle hooks. | **watch** |
| Cloud and plans | Codex cloud runs tasks in a managed workspace; Plus is $20 a month and includes Codex on web, CLI and IDE; local and cloud share one allowance ([cloud](https://learn.chatgpt.com/docs/cloud.md), [pricing](https://learn.chatgpt.com/docs/pricing.md), the latter partly summary). | Whether Yaaf has a Plus plan is not known to me. | **trial** only as an independent second reviewer if a plan already exists; never required |

What applies, in one line: one `AGENTS.md`, one `.agents/skills/` folder and one `.agents/hooks.json` already serve both tool families. Add studio skills there, keep the Claude-specific parts (`model:` in agent files, `.claude/settings.json` denies) in `.claude/`.

---

## 4. Plan budget (Anthropic pages only)

Read 2026-12-20. The two Help Center articles show "Updated yesterday" with no absolute date, so treat them as roughly 2026-12-19 and re-read before relying on any figure.

### $20 Claude Pro

- **Price:** $20 a month billed monthly (US); the pricing page shows $17 a month on annual billing ($200 up front). Tax excluded. Sources: [Pro help article](https://support.claude.com/en/articles/8325606-what-is-the-pro-plan), [pricing](https://claude.com/pricing).
- **Included:** Claude Code (terminal and supported IDEs), Opus, Sonnet and Haiku, Projects, Research, hand off and schedule tasks, and Claude Duet. **Fable is "Usage credits" only** on Pro, not included. API usage through the Console is not included. Source: pricing page table.
- **Limits:** a five-hour limit and a weekly limit across all models. "How fast you reach a limit depends on the model you use, how long your chats are, and how large your files are." The weekly limit resets at a fixed time assigned to the account, shown at Settings, Usage. Pro is the 1x tier (Max 5x, Ultra 10x weekly). **No message, prompt or token counts are published for Pro.** Sources: Pro help article, pricing page.
- **Shared pool:** all activity in Claude and Claude Code, including IDE use, counts against the same limits. Cloud sessions count toward them too, with no separate VM charge, and parallel tasks use limits proportionately ([Claude Code on the web](https://code.claude.com/docs/en/claude-code-on-the-web)).
- **Wrap-up allowance:** on Pro, once per weekly period, Claude Code may finish a step in progress when the five-hour limit is reached; it counts toward the weekly limit ([Claude Code with Pro/Max/Ultra](https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-max-or-ultra-plan)).
- **Going over:** Pro can turn on usage credits. Claude Code may also offer pay-as-you-go API credits at standard API rates; declining keeps work inside the plan. Anthropic reserves the right to add weekly or monthly caps and model or feature limits.
- **Recent change:** on 2026-05-06 Anthropic doubled Claude Code's five-hour limits for Pro, Max, Team and seat-based Enterprise, and removed the peak-hours limit reduction on Claude Code for Pro and Max ([announcement](https://www.anthropic.com/news/higher-limits-spacex)). No absolute numbers were given.

### Claude Duet

There is **no Duet trial** on the pages I read, including the [product page](https://claude.com/product/claude-duet) and the [launch article](https://claude.com/resources/articles/claude-duet) (2026-10-21, updated 2026-12-10), which mention none. If Yaaf saw a trial offer, check Settings, Usage in the account. What exists, from the [Duet help article](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet) (shows "Updated yesterday") and the changelog posts of [2026-10-21](https://claude.com/changelog/claude-duet-research-preview) and [2026-12-10](https://claude.com/changelog/claude-duet-out-of-research-preview):

- Out of research preview since 2026-12-10, no waitlist. Available on Pro, Max, Ultra and Team "at no additional cost".
- It is a proactive agent that checks connected tools such as email and calendar and picks up tasks.
- It "uses the same usage limits as the rest of your plan". Proactive background work (morning brief, check-ins) "counts toward your weekly limit but not your five-hour limit". Larger jobs and higher effort use more. At a limit, the brief and check-ins pause.
- On Pro the model cannot be chosen; it runs on Claude Opus 5.5.
- Not available if the plan is billed in the UK, Switzerland or the EEA.
- The nearest thing to a trial was the research-preview **limit resets** (Settings, Usage), each refilling both five-hour and weekly limits. The page says unused resets "expire on December 15, 2026". That date has passed, so assume none remain; check Settings, Usage.

Implication for the studio: Duet's background work eats the same weekly meter the build agents use. It has no role in this repo, so keep it disabled for any connector that touches repo or Cloudflare accounts, and leave it out of the weekly budget except as a reserve line.

---

## 5. Studio design

### Roles and models

Model names are the aliases from the model config page (`opus` = Opus 5.5, `sonnet` = Sonnet 5.5, `haiku` = Haiku 5.5, read 2026-12-20). Fable is excluded because Pro includes it only through usage credits.

| Role | Does | Model and effort | Where |
|---|---|---|---|
| **Yaaf (owner)** | Sets priorities, approves exact candidates, holds every deploy, secret and merge decision | n/a | Phone and Mac |
| **Producer** | Turns a GitHub issue (labels `agent-brief`, `waterline`) into a one-page brief: goal, files, gates, risks, what "done" means | Sonnet, medium | Mac or cloud |
| **Planner** | For anything touching shaders, SDF, collision, camera or performance: reads the matching `CONTEXT.md`, ADR-044 to ADR-050, writes the plan and test list. Stops for Yaaf on scope | Opus, high | Mac |
| **Scout** | Repo search, log reading, CI log triage, listing which files a change touches | Haiku, low (project `Explore` override) | Either |
| **Builder** | Implements one brief on one branch off `main`, tests first where logic is pure (SDF, boat controller, camera pose) | Sonnet, medium | Mac for stage code; cloud for logic-only and docs |
| **Verifier** | Runs the gate and gathers evidence (see below). Reports failures verbatim | Sonnet, low | Mac |
| **Reviewer** | Fresh-context review of the diff against the brief and `AGENTS.md`; uses `/code-review` at its default level, never `ultra` | Opus, medium | Either |
| **Device tester** | Real iPhone capture with the remote Web Inspector and the `?debug` protocol | Yaaf, with Verifier preparing the checklist | Mac plus phone |

The owner's standing rules still apply: work inline by default, spawn parallel workers only from the owner's profiles, and use the Haiku Worker profile rather than ad-hoc Sonnet workers.

### How work moves, issue to Yaaf's approval

1. **Issue.** A GitHub issue with `agent-brief` and `waterline` labels. Producer writes the brief into the issue comment, no code yet.
2. **Plan.** Planner (Opus) only if the change is on the risk list: `stage/` shaders, `sdf.ts`, `boatController.ts`, camera, bundle budget, Access or any Cloudflare setting. Otherwise skip.
3. **Build.** Builder branches off `main` (no stacked branches) and edits with file tools, per `AGENTS.md` rule 9.
4. **Verify.** On the Mac: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm e2e`. Anything under `apps/web/src/app/world/stage/` also needs `pnpm lookdev:snap` and a look at the captured PNGs for silhouette, palette, framing and zero console or shader errors (ADR-050). A change that can affect speed also needs the phone capture.
5. **Candidate.** The session commits **locally only** and writes a candidate card into the scratchpad or the issue: branch, exact commit SHA, `git diff --stat`, gate results, `lookdev:snap` image paths, phone capture numbers if any, known risks, files on protected paths.
6. **Yaaf's approval.** Yaaf approves **that SHA**. If the branch moves by one commit, the approval is void and a new card is needed.
7. **Push.** Only after approval, push that branch (never `main`, never force). Open the PR as a **draft** (the `agent-pr.yml` dispatch takes `inputs[draft]=true`; REST flow in [`docs/runbooks/cloud-sessions.md`](../runbooks/cloud-sessions.md)). While it is a draft, `.github/workflows/auto-merge.yml` skips it.
8. **CI and owner review.** `CI Gate` runs. Agents never merge, enable auto-merge, or deploy.

**Unresolved conflict with the repo's automation.** The default Agent PR flow in `AGENTS.md` rule 4 arms squash auto-merge, and `auto-merge.yml` re-arms every ready agent-App PR after each CI run and every 15 minutes. So the moment a draft agent PR is marked ready, auto-merge turns on, and GitHub merges it once `CI Gate` is green (plus owner approval on protected paths). That breaks this studio's "no auto-merge" rule. A draft is therefore only a holding state, not a solution. Yaaf has to pick one, and I did not edit either file:

- change `auto-merge.yml` (a protected workflow, owner review) so WaterLine PRs are excluded, for example by a label; or
- have Yaaf open and merge WaterLine PRs outside the agent App, so the sweep never sees them.

### Mac mini versus cloud

**Default: the Mac.** Reasons: the checks that matter for WaterLine need a real browser and GPU (`lookdev:snap`, `pnpm e2e`, Web Inspector to a cabled phone), and local sessions can keep unpushed work private.

| Work | Place | Why |
|---|---|---|
| Anything in `stage/`, shaders, lookdev, e2e, phone capture | **Mac** | Needs GPU, Playwright WebKit and the phone |
| Candidate commits before approval | **Mac** | Cloud sessions clone from the remote, so unapproved work would have to be pushed first |
| Research, issue triage, briefs, docs, runbook edits | Cloud or Mac | No GPU needed |
| Pure logic with Node tests (scoring, `bay.ts` projections, `sdf.ts` maths) | Cloud after Yaaf approves a push, or Mac | Vitest runs anywhere |
| CI log reading, PR status polling | Cloud | REST via `gh api`; the cloud proxy rejects GraphQL (`docs/runbooks/cloud-sessions.md`) |
| Cloudflare read-only audits | Either, via the connector | Rule 6 |

Cloud sessions load project `.claude/skills/` and `.claude/agents/` but not `~/.claude/` (skills docs, read 2026-12-20), so put studio tooling in the repo.

### Weekly usage budget

The plan publishes no absolute numbers, so this budget is in **shares of the weekly meter**, read from Settings, Usage (and `/usage` for attribution). This is a **proposal**, not a Cloudflare- or Anthropic-sourced figure; tune it after two weeks of real readings.

| Share of weekly meter | Spend | Model |
|---|---|---|
| 15% | Planning and review on risky changes | Opus |
| 45% | Building and fixing | Sonnet |
| 10% | Search, triage, log reading | Haiku |
| 15% | Verification runs and candidate cards | Sonnet |
| 15% | Reserve: reruns, a surprise bug, and Duet's background work if enabled | any |

The costs page says to start with Opus for most coding. That advice is about API token cost per task. On Pro, everything draws on one shared weekly meter with no published size, and Opus use depletes it faster than Sonnet (Anthropic: reaching a limit "depends on the model you use"), so this budget spends Opus where judgment matters and builds on Sonnet. *Inference:* the exact exchange rate between models is not published; measure it with `/usage`.

Habits that stretch it:

1. Check Settings, Usage on the first working day to learn the reset time, and again mid-week. Stop starting Opus sessions above ~70% used.
2. One Opus session per five-hour window, started with the brief already written. Sonnet for everything else.
3. No parallel cloud tasks; they draw down the pool proportionally.
4. Put the Haiku `Explore` override in `.claude/agents/` and keep subagent fan-out off by default.
5. `/clear` between unrelated issues; keep `AGENTS.md` short and push detail into `CONTEXT.md` files and skills, which load only when used.
6. Leave usage credits and API credits off. If a limit is hit, stop, or use the one wrap-up allowance, and note it in the issue.
7. Rhythm: Monday brief and plan (Opus), Tuesday to Thursday build (Sonnet), Friday verify, phone capture and review. Weekend is reserve.

---

## Open items for Yaaf

1. **Auto-merge conflict (blocking).** Pick how WaterLine PRs avoid `auto-merge.yml` (section 5, after step 8). Until then, no session opens a WaterLine PR, even as a draft.
2. Approve adding `.claude/agents/Explore.md` (`model: haiku`) and brief/verifier skills; they need files outside `docs/studio/`.
3. Decide whether to look at `run_worker_first` negative patterns and a `_headers` file (section 2, rows 3 and 4). Both touch Access posture or cache behaviour.
4. `docs/costs.md` should say 500 MB per D1 database on Free (row 6) and cite the new Observability pricing.
5. Is a Codex plan available for the optional second-reviewer role?
6. Run the phone-over-HTTPS test once and record whether a plain LAN `http://` page can use WebGPU.

## Source index

All fetched 2026-12-20. "dateModified" is the date shown on the page.

- WebKit: [Safari 26.0](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/) (2025-09-15), [26.2](https://webkit.org/blog/17640/webkit-features-for-safari-26-2/) (2025-12-12), [26.4](https://webkit.org/blog/17862/webkit-features-for-safari-26-4/) (2026-03-24), [WWDC25 beta](https://webkit.org/blog/16993/news-from-wwdc25-web-technology-coming-this-fall-in-safari-26-beta/) (2025-06-09), [Enabling Web Inspector](https://webkit.org/web-inspector/enabling-web-inspector/) (updated 2025-03-19)
- Others: [Playwright browsers](https://playwright.dev/docs/browsers), [three.js releases](https://github.com/mrdoob/three.js/releases)
- Cloudflare (dateModified): [cf](https://developers.cloudflare.com/cf/) (2026-12-09), [headers](https://developers.cloudflare.com/workers/static-assets/headers/) (2026-12-16), [binding](https://developers.cloudflare.com/workers/static-assets/binding/) (2026-11-30), [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) (2026-12-16), [Observability pricing](https://developers.cloudflare.com/observability/pricing/) (2026-12-14), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) (2026-12-17), [Cron](https://developers.cloudflare.com/workers/configuration/cron-triggers/) (2026-12-16), [Rate limit](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) (2026-11-12), [Pages to Workers](https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/) (2026-11-30), [Builds limits](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/) (2026-10-28), [Version URLs](https://developers.cloudflare.com/workers/configuration/previews/) (2026-12-16), [Gradual deployments](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/gradual-deployments/) (2026-11-30), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) (2026-11-30), [D1 read replication](https://developers.cloudflare.com/d1/best-practices/read-replication/) (2026-12-08), [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) (2026-12-14)
- Anthropic: [Pro plan](https://support.claude.com/en/articles/8325606-what-is-the-pro-plan), [Claude Code with Pro/Max/Ultra](https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-max-or-ultra-plan), [pricing](https://claude.com/pricing), [higher limits (2026-05-06)](https://www.anthropic.com/news/higher-limits-spacex), [Duet help](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet), [Duet research preview (2026-10-21)](https://claude.com/changelog/claude-duet-research-preview), [Duet GA (2026-12-10)](https://claude.com/changelog/claude-duet-out-of-research-preview), Claude Code docs: [sub-agents](https://code.claude.com/docs/en/sub-agents), [skills](https://code.claude.com/docs/en/skills), [hooks guide](https://code.claude.com/docs/en/hooks-guide), [SDK overview](https://code.claude.com/docs/en/agent-sdk/overview), [web](https://code.claude.com/docs/en/claude-code-on-the-web), [costs](https://code.claude.com/docs/en/costs), [model config](https://code.claude.com/docs/en/model-config)
- OpenAI Codex (via redirect to learn.chatgpt.com): [AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md.md), [skills](https://learn.chatgpt.com/docs/build-skills.md), [subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents.md), [hooks](https://learn.chatgpt.com/docs/hooks.md), [rules](https://learn.chatgpt.com/docs/agent-configuration/rules.md), [cloud](https://learn.chatgpt.com/docs/cloud.md), [pricing](https://learn.chatgpt.com/docs/pricing.md)
- Repo files read: `AGENTS.md`, `docs/status.md`, `docs/costs.md`, `docs/runbooks/cloud-sessions.md`, `apps/web/cloudflare.config.ts`, `apps/web/package.json`, `apps/web/scripts/budget.mjs`, `apps/web/src/app/world/CONTEXT.md`, `apps/worker/CONTEXT.md`, `.agents/CONTEXT.md`, `.claude/settings.json`
