# Working from a cloud session

In a cloud session the GitHub proxy rejects GraphQL, so `gh pr create`, `gh pr merge`, `gh pr checks`, `gh pr ready` and `gh issue` fail. Use REST through `gh api`. Bodies go in a file written with the Write tool (AGENTS.md rule 9). The calls below were run from a cloud session on 2026-12-20.

Set once: `REPO=yaaf-some/career-os` (the repository path, never an email).

## Current workflow (owner-approved, 2026-12-26)

This section supersedes older conflicting environment and workflow examples below; those are retained as dated operational history. The reverse pyramid (prove the cheapest deterministic layer before escalating) and Warband coordination rules remain unchanged. Keep the roadmap, REVIEW.md, protected gates, one writer per task, independent fresh review, and the existing Agent PR/CI/Release pipeline.

### Route work by what it proves

- **Cloud by default:** routine implementation, unit/integration tests, synthetic local D1, type checking, lint, build, deterministic replay, and browser functional/layout tests. Inspect cloud frames for broken geometry, composition and readability, not real-GPU fidelity or throughput. Use the locked toolchain and record actual checks; no production credentials, account access, job data or inference are required in this dedicated verification workspace.
- **Mac only when needed:** real GPU/backend behavior, art/visual fidelity and the required real-GPU shots, Blender/Krita work requiring their desktop/hardware capabilities, Xcode/iOS Simulator or hardware-specific debugging. Headless asset processing that needs none of those can remain in cloud. Simulator and Playwright WebKit phone profiles exercise engine/layout behavior; neither proves physical iPhone performance, thermal behavior, or PWA acceptance.
- **Physical iPhone 17 (owner’s actual handset) only at milestones:** the owner accepts a named build on real Safari and installed PWA, on the same reproducible route. Record cold startup to controllable steering, cast-off, steering/approach, real cast/retry/catch, report/Jobs access, and safe return. Replay continuously for 5–10 minutes (same seed, route, weather, inputs/settings and measurement procedure; manual inputs may be timed checkpoints). Record build SHA, device/OS/browser/mode, renderer, DPR and render scale, first- and last-minute frame p95 (each ≤33.4 ms), black frames/stalls, and any thermal degradation. Stable 60 FPS (about 16.7 ms/frame) is the aspiration, not a measured claim. Compare like-for-like device, browser, backend, resolution and route; report differences and any unverified mode. No simulator, cloud or Mac result substitutes for this sign-off.

### Deterministic evidence before hardware

Write a failing check first, then replay the actual controller and game-state transitions using fixed seed, clock/tick, starting state and input schedule. Real controller outputs must drive the voyage; do not replace movement, collision, fishing or decisions with a fake success, teleport or scripted state assignment. A test may inject controlled inputs and synthetic fixtures through supported seams. Compare numeric outputs with explicit units and predeclared tolerances (e.g. pose/heading/speed, time, clearance, collision, state transitions and catch/decision IDs); require every invariant and a complete route, not merely a dialog or screenshot. Include at least one negative control: a deliberate bad input or violated invariant must fail. Keep baseline and candidate on the same platform/toolchain and record these in the receipt; distinguish deterministic simulation values from real wall-clock/render telemetry. Do not claim cross-platform pixel or FPS equivalence.

A reproducible receipt names the exact SHA, dirty state (if any), environment/toolchain, fixture/seed, clock and input route, command, thresholds, actual metrics and pass/fail per assertion, negative-control outcome, and any missing artifacts or tests. No private data. Keep the receipt and relevant frames/logs with the task evidence; review before publication. Do not quietly relax a tolerance or retry until green.

Run the headless voyage replay from the repository root (use a unique local receipt filename, not a committed output):

```sh
VOYAGE_RECEIPT_PATH=/tmp/waterline-voyage.json pnpm --filter @career-os/web test src/__tests__/voyageReplay.test.ts
```

The replay advances the production entity-component simulation at 60 fixed ticks per second; it checks the berth-to-role-float-to-berth route, hull clearance and a separate head-on impact, including deliberate disabled-collision, impossible-target and incomplete-route failures. It checks the discrete command trace and arrival ticks exactly, and measured positions/angles against explicit 0.001-unit/radian tolerances. The initial Linux x86-64 (Node 24.24.0) and Mac arm64 (Node 26.14.0) runs matched both normalized receipt hashes exactly (3,078 voyage ticks and 360 impact ticks, collision-disabled mutant failed at tick 43); future comparisons still use the declared tolerances rather than requiring general cross-platform bit identity. It is not a browser frame-rate or complete career-flow test: real catch, persistence, rendering, interaction and device gates remain separate. On failed checks, inspect the test assertions; a pass receipt is emitted only on a passing replay.

### Optional standalone local D1 oracle (S12-05)

The [standalone workerd parity gate](../../experiments/workerd/README.md) is a separate, opt-in backend development check. It uses the same exact engine as the existing locked Miniflare closure, actual app routes and SQL migrations, synthetic data, a real guarded-write race, post-acknowledgement process kill/restart, and a deliberate stale-write mutation on both adapters. It needs an explicitly provisioned checksum-verified executable and local standard-library Python; no credentials, download, installation or production binding. Only the tested macOS arm64 artifact is currently enabled; a cloud host without a reviewed matching artifact/closure is blocked rather than silently substituted. The mandatory actual local D1 CI gate remains unchanged. Standalone recovery does not certify managed D1 semantics or justify moving production.

### Publish and release

No draft PRs in the new workflow: keep incomplete/unreviewed candidates in their branch/workspace, prepare checks, evidence and a fresh review before opening a ready PR through the Agent PR application. Use the supported `inputs[draft]=false` dispatch below with authorization for the exact verified head. The explicit owner direction takes precedence for Khan Maykr’s current work over the older draft-first workflow text in AGENTS.md; no protected rule files were edited, and all existing gates, required Mac visual evidence and protected review requirements remain. If tooling or protected gates block ready-only delivery, leave the candidate unpublished and report the blocker; never bypass them. No manual merges, auto-merge toggles, force-pushes or direct production writes. Check the actual PR head against its verified SHA and the newest CI Gate for that exact SHA; review/CODEOWNERS and resolved threads still apply. Release is a separate outcome.

### Dedicated cloud pilot receipt (2026-12-26)

Pilot baseline: `aec764c9e6ef88e1bd8ee456882aaa7222b8d6e3`, 9 logical CPU cores, 9.7 GiB RAM, Node 24.24 and available pnpm 11.25. A frozen-lockfile install using that available pnpm took 22.9 s; this is not the pinned-toolchain result. The repo pins pnpm 12.29.0 and an exact Corepack install was blocked by the read-only store operation lock. Full lint/types passed; Web tests: 524 passed; Worker: 712 passed, one existing skip and one privacy safety test blocked by the mounted `.git` sentinel. This is not a fully green gate or a claim that all Worker tests passed. A later isolated run in the same cloud service, with approved ephemeral fixture writes and no sentinel present in its `/tmp`, passed all eight unchanged import-backup privacy tests (including rejecting the in-repository write). Worker rerun: 713 passed and one existing skip. The full Web rerun had one unchanged 20-second solid-body timeout, which passed on isolated rerun (14/14 in that file); do not treat the full run as green.

Provision a dedicated writable package store/operation lock and temporary workspace genuinely outside the checkout for the supported pinned-toolchain and privacy test prerequisites, without modifying or bypassing the mounted sentinel. Never disable or loosen the privacy guard, hide its blocked test, or change protected rules to make the environment pass. If the isolated environment cannot meet these requirements, classify it as an environment blocker and leave the gate unverified; repair provisioning normally. Fixtures remain fictional and local only, with production credentials absent.

### Research lane, not a runtime commitment

The [locked rules toolchain](rules-toolchain.md) runs the existing mandatory rules gate with the same reviewed Python, PyYAML, Node and ShellCheck versions on supported Mac and Linux hosts. Use a private durable artifact cache outside the checkout; a reset worker must reverify or explicitly recover the locked public artifacts, never fall back to incidental PATH tools.

Before native experiments, use the optional [toolchain doctor](toolchains.md) to check exact reviewed compiler, target and linker identities and execute capability-specific smokes. A reset cloud worker or mismatched build fails closed; this is not an installer or required CI dependency.

Keep the TypeScript baseline first. A native Rust validator/replay benchmark is worthwhile only with measured gain under the same fixtures, inputs, invariants and evidence; no rewrite or required dependency adoption. Blood is [pre-alpha](https://github.com/anomalyco/blood): the maintainers document ownership-checker gaps, no compatibility promise before 1.0, and unaudited cryptography/TLS. Evaluate it only in an isolated research lab, never as a required CI dependency or part of the shipping route. Model-check a finite inventory workflow with deliberate invalid transitions; this checks the model, not the production implementation. Rust can also compile to [Wasm for Cloudflare Workers](https://developers.cloudflare.com/workers/languages/rust/), but that is a separate, profile-driven decision. The Dec 26 default Dot pilot had no `rustc`, `cargo` or `blood` in PATH; the historical Claude environment below lists cargo-built tools, not that pilot. An isolated Linux lab pinned and checksum-verified Rust 1.85.1 and Blood 0.0.24 without global installs. Rust and Node agreed on all 19 synthetic receipt cases; median throughput was 10,495 vs 5,832 validations/s (five alternating runs), not game performance. Blood’s VM and official verifier explored a finite 57-state/399-edge catch model and rejected four deliberate mutations; native linking was unavailable without Clang. TypeScript reached the same graph. The Mac has Clang 21 and Rust 1.100.1 installed; Blood’s macOS ARM target is upstream-supported but not yet tested there. Keep all trials isolated and version-pinned; revisit adoption only against a measured benefit and the normal review process.

## Publish an approved candidate

A task in an active stage of [the studio roadmap](../studio/ROADMAP.md) is already authorized: the owner's approval of the stage covers pushing its branch, opening it as a draft, and marking it ready once `scripts/check.sh`, the fresh review and the evidence are in ([operating model](../studio/OPERATING-MODEL.md)). Put the task ID in the title (`[S1-02] …`). Mark it ready with `gh api -X POST repos/$REPO/pulls/N/ccr/ready_for_review` in a cloud session, or `gh pr ready N` on the Mac.

A Claude Code Project thread also treats a task the owner asked for in the project chat as authorized, and may take other reversible work as far as a draft PR. Art taste or direction stays a draft until the owner approves it there.

Otherwise, for anything outside the roadmap, start only after the owner explicitly authorizes the remote action on the exact candidate SHA. Before asking, state the head/base, verification gaps, public visibility, whether the PR will be draft or ready, and any automatic merge or deployment consequences. Recheck `HEAD` against the approved SHA before pushing. If the candidate changes, verify it again and obtain approval before publishing the new SHA.

After approval for the branch push and draft PR, push the branch off `main` and write `pr.md` with the editor file tool. Follow `.github/pull_request_template.md` (including `Made by`). Dispatch explicitly as draft:
```sh
gh api -X POST repos/$REPO/actions/workflows/agent-pr.yml/dispatches -f ref=main \
  -f 'inputs[head]=branch-name' -f 'inputs[title]=…' -F 'inputs[body]=@pr.md' \
  -f 'inputs[draft]=true'
```
Use `-f 'inputs[draft]=false'` only if the owner explicitly approved opening ready on that SHA. Ready is the release decision: the agent App can arm squash auto-merge. There are no stacked PRs: every PR branches off `main`; if a step needs the one before it, wait for that PR to merge, then branch again. The dispatch returns nothing; confirm the PR's author, head SHA, draft status, and auto-merge state:
```sh
gh api "repos/$REPO/pulls?state=open&head=${REPO%%/*}:branch-name" --jq '.[0] | {number, author: .user.login, head: .head.sha, draft, auto_merge}'
```
The author should be `career-os-agent-ys[bot]`. If no PR appears, read the Agent PR run (`gh api "repos/$REPO/actions/workflows/agent-pr.yml/runs?per_page=1"`, then its jobs, as under "Read a failed CI log").

If the App is unavailable or the observed PR does not match the approval, stop and report the actual state. Do not fall back to a direct PR or dispatch again before checking what happened.

## Read CI (the `CI Gate` check)
```sh
sha=$(git rev-parse HEAD)
gh api repos/$REPO/commits/$sha/check-runs --jq '.check_runs[] | "\(.name): \(.status) \(.conclusion)"'
```
Wait for it by polling that call every 10 to 15 seconds until the newest `CI Gate` is `completed` (marking ready starts a second run on the same commit); do not sleep for long fixed times.

## Merging is GitHub's job
A session never turns auto-merge on or off, and merges only in the one Project-thread case in the [operating model](../studio/OPERATING-MODEL.md#merging). In sessions that run the hooks, the guard refuses `gh pr merge`, `pulls/N/merge` and `ccr/auto_merge` (ADR-041). For ready agent PRs, Agent PR arms squash auto-merge on creation and the Auto-merge workflow re-arms it where that failed (after each CI run and on a schedule GitHub often delays, ADR-036). GitHub merges when the `main` ruleset is satisfied: `CI Gate` is green, every review thread is resolved and, on a CODEOWNERS path, the owner has approved. Check and report those states; do not bypass a blocker. If a PR sits open, read why:
```sh
gh api repos/$REPO/pulls/$N --jq '{state: .mergeable_state, auto: (.auto_merge != null)}'
```
`blocked` on a CODEOWNERS path means it waits for the owner; `blocked` elsewhere means `CI Gate` has not passed. If `auto` is false on a ready agent PR, the next sweep arms it unless `ruleset.sh ready` fails.

A roadmap task's draft is marked ready once its checks, review and evidence are in, which starts a CI run that gets auto-merge armed (`gh api -X POST repos/$REPO/pulls/N/ccr/ready_for_review`). Work nobody asked for stays draft until the owner approves that exact head. Recheck the PR head before changing its status, then report CI, any pending CODEOWNERS review, and Release separately.

## Read a failed CI log
```sh
# which run and which job failed
gh api "repos/$REPO/actions/runs?head_sha=$sha" --jq '.workflow_runs[] | "\(.id) \(.name) \(.conclusion)"'
gh api repos/$REPO/actions/runs/$RUN/jobs --jq '.jobs[] | "\(.id) \(.name): \(.conclusion) | failed steps: \([.steps[]? | select(.conclusion=="failure") | .name] | join(","))"'
# the log, with colour codes removed, narrowed to the problem
gh api --allow-escape-sequences repos/$REPO/actions/jobs/$JOB/logs | sed 's/\x1b\[[0-9;]*m//g' | grep -nE 'Error|error|FAIL|denied' -A3 | head -60
```
`gh api` refuses a log containing terminal escapes unless `--allow-escape-sequences` is given; the `sed` strips them. Logs can contain resource names: do not paste them into issues or PR text unread (the repository is public).

## Release and approvals
Merging to `main` starts **Release** (`release.yml`), which runs Deploy whenever runtime code changed. A manual Release run waits for the owner in `production-approval`. Do not approve it from a session: approval is the owner's (AGENTS.md rule 5).
```sh
gh api "repos/$REPO/actions/runs?event=push&per_page=5" --jq '.workflow_runs[] | "\(.name) \(.status) \(.conclusion) \(.head_sha[0:7])"'
```

## The cloud environment (2026-12-10)
Sessions for this repository run in the owner's personal cloud environment named `career-os` (claude.ai → Settings → Environments). Nothing here assumes the Mac.

**Setup script** (runs as root on each fresh container, before Claude starts): `bash scripts/cloud/setup.sh`. It runs `pnpm install --frozen-lockfile` at the repository root (one pnpm workspace, `apps/web` and `apps/worker`), `apt-get install gitleaks shellcheck`, Playwright's Chromium and WebKit at the lockfile's Playwright version, with their system libraries (the image's own Chromium can be older than the pinned one, and it has no WebKit libraries), and the studio asset tools: Sculta v0.4.7, Hullyeah and Jolteon built from source with cargo at the pinned commits in the script, and Blender 5.3.1 as the `bpy` wheel from PyPI in `/opt/studio/bpy`, behind a `blender` command (`scripts/cloud/blender-bpy`) that runs `blender -b -P script.py -- args` the way the asset pipeline calls it. The studio part took 89 s on a warm cargo cache in the Dec 22 pilot; `--web` skips it. Each step warns instead of failing, so a broken step never blocks a session. The checks a session runs are `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` (which includes the `cf deploy --prebuilt --dry-run` bundle check, ADR-042). Playwright in the image is global, so an ES module check (`import … from 'playwright'`) needs `playwright@<same version>` installed in its scratch folder.

**Network:** limited. Package registries (npm, apt) and connector hosts are open; the allowlist adds `github.com`, `api.github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`, `cdn.playwright.dev` and `playwright.download.prss.microsoft.com` (WebKit download), and the three job boards' APIs (`boards-api.greenhouse.io`, `api.lever.co`, `api.ashbyhq.com`) for debugging discovery. The app's own hostname is added by the owner with the operator secret below. A request the proxy refuses names the host; the owner widens the list in Settings.

### What the environment holds
Secrets go in **Network secrets**: the proxy adds the header to requests for that host, so the value never enters the container, a log or a transcript. Non-secret values go in **Environment variables**. Never paste either into chat.

| Name | Kind | For | Value from | Scope |
|---|---|---|---|---|
| `CAREER_OS_HOST` | variable | operator calls (`https://$CAREER_OS_HOST/api/...`) | the app's custom domain | not secret, but never committed (rule 1) |
| `CF-Access-Client-Id` on the app host | network secret | the operator lane (`docs/runbooks/operator.md`) | the `career-os-operator` service token | Access lets it read `/api/*`; the Worker lets it write only its lane |
| `CF-Access-Client-Secret` on the app host | network secret | same | same; if the secret was not kept, refresh the token (Zero Trust → Access → Service credentials) and put the new one here | same |

### Deliberately absent
- **A Workers AI token:** model tests run in the Worker, through its own AI binding, on the owner's route (`docs/runbooks/golden-set.md`, ADR-046). If an older environment still has an `Authorization` network secret on `api.cloudflare.com` or a `CLOUDFLARE_ACCOUNT_ID` variable, delete them and revoke that token.
- **Write-scoped Cloudflare tokens** (deploy, D1 edit). Deploys go through CI (rule 4). D1 reads and audits use the Cloudflare connector ([cloudflare.md](cloudflare.md)). A D1 write the owner approves (import, restore) uses a short-lived D1 Edit token the owner creates for that one job and revokes afterwards.
- **GitHub tokens:** the session's GitHub access covers git and `gh api`.
- **An Anthropic API key:** the session is the Claude reader; the operator lane needs only the service token.

### Check what a session has, without printing values
```sh
[ -n "${CAREER_OS_HOST:-}" ] && echo "CAREER_OS_HOST set" || echo "CAREER_OS_HOST missing"
curl -s -o /dev/null -w '%{http_code}\n' -H 'X-CareerOS-Client: web' "https://$CAREER_OS_HOST/api/operator/queue?limit=1"   # 200: operator secret works
```
A 403 or 302 from the app means the operator headers are missing or wrong.

## 3D Look-Dev & Visual Verification (Local vs. Cloud)
Both local and cloud sessions share one deterministic look-dev contract (`apps/web/src/app/world/stage/engine/worldConfig.ts`):

- **Deterministic URL presets:** Load `/?lookdev=<preset>&t=<seconds>` (presets: `cove-night`, `cove-day`, `cove-dusk`, `harbour`, `storm`; add `&hud=1` to keep HUD visible). This freezes the simulation clock and places the boat, camera orbit, solar mix, and swell identically on every machine.
- **Cloud visual self-check:** Before opening a 3D PR from a cloud session, run `pnpm lookdev:snap` (or `pnpm lookdev:snap -- --presets=cove-night,harbour --no-build`). It serves `dist-demo` on port `4174`, launches headless Chromium (ANGLE/SwiftShader on Linux, ANGLE/Metal on macOS), captures `393×852` DPR `2` PNGs into `/tmp/career-os-lookdev/` alongside `manifest.json` (backend, console errors, page errors), and fails if any scene error occurs. Inspect the PNGs for silhouette, framing, palette, and shader errors — never use cloud SwiftShader FPS as a performance metric.
- **Screenshots to judge the look:** they come from the Mac, not the cloud: [shots.md](shots.md).
- **Local Mac + iPhone feel & GPU profiling:** Run `pnpm --filter @career-os/web dev -- --host` over LAN/Tailscale and open `/?debug` on iPhone Safari to tune boat heft, drag, turn rate, and fog live, then tap **Copy Preset JSON** to paste locked values back into `worldConfig.ts`. Profile frame time, draw calls, and WebGPU/WebGL memory via macOS Safari Develop → Web Inspector → Graphics tab.

## Tools
Installed by the setup script: `gitleaks`, `shellcheck`, Playwright's Chromium and WebKit, `sculta`, `hullyeah`, `jolteon` and `blender` (bpy, no GUI, no GPU). With these, `bash scripts/assets/build.sh <id>` builds both kinds of asset in a cloud session: `.studio.mjs` kits (Bellwatch 8 s, trawler 12 s in the pilot) and Blender `.py` builders (the Bell Marsh kit in 5 s, byte-identical to the Mac's raw GLB). Studio kits built on Linux match the Mac's triangle counts but not always its bytes (the trawler's hull welds differently), so rebuild a kit on one kind of machine and don't commit a rebuild that changed nothing in its source. A WebKit look at the scene with draw calls and triangles: `WL_PRINT_SHOTS=1 pnpm --filter @career-os/web e2e -- lookdev-webkit --project 'iPhone 17 Pro'` prints a `WL_LOOKDEV` line and saves `lookdev-webkit.jpg` under `apps/web/test-results/`; in CI the same test prints the picture as base64 on branches named like `feat/cloud-…`. Preinstalled: Node 22, `gh`, `jq`, Chromium with Playwright. `bash scripts/check.sh --full` runs the browser suite, about 6 minutes of it on 4 vCPU without a GPU: run it in the background, so a tool's 10-minute limit can't cut it off. `cf` comes from `apps/web/node_modules` (ADR-042); sessions use it for builds, dry runs and read-only commands, and the guard refuses anything that deploys or writes the live account. Not installed: `actionlint`, `zizmor`, and Hallmark's `sloplint`. `CI Gate` stays the merge check.
