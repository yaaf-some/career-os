# Cloud-first development and publishing

Use a writable isolated workspace and the exact reviewed source and locked toolchain. Routine verification needs no production credentials or private data. The repository may be accessed through a verified cloud GitHub connection; session-specific capabilities differ. In sessions limited to REST, use `gh api`, not GraphQL-dependent `gh pr` commands.

## Route work by what it proves

- **Cloud first:** implementation, deterministic unit/integration/replay checks, real synthetic local D1, lint/types/build, and browser functional/layout tests. Inspect software-rendered frames for defects, not GPU throughput.
- **Mac only when needed:** real GPU/backend fidelity and required [native shots](shots.md), desktop asset tools, Xcode/iOS Simulator, or hardware-specific debugging. Promote verified cloud-built artifacts rather than repeatedly installing build dependencies. Headless asset work can stay in cloud where the provisioned tools suffice.
- Provision the versions locked in the repository; do not bypass a read-only package store, missing library, privacy guard or unsupported environment. A warning in the legacy `scripts/cloud/setup.sh` bootstrap is not verification. Use a reviewed durable artifact cache and writable scratch genuinely outside Git. No global install, paid trial or production credential is required for deterministic verification.

### Deterministic checks before hardware

Write the failing check, then replay the actual controller/state transitions with fixed seed, clock/tick, inputs, starting state and complete route or action. Test deliberate breakage, not a count of assertions. Real movement, collisions, fishing and durable decisions must originate from the actual owners; no teleport, scripted success or simulated production state.

Run the headless route from the repository root, on an explicitly provisioned frozen workspace:

```sh
VOYAGE_RECEIPT_PATH=/tmp/waterline-voyage.json pnpm --filter @career-os/web test src/__tests__/voyageReplay.test.ts
bash scripts/check.sh
```

This replay uses the production controller at 60 fixed ticks per simulated second; compare command/arrival ticks exactly and physical values against the declared tolerances (0.001 units/radians in the existing replay). Disabled-collision, impossible-target and incomplete-route mutants must refuse. It proves the declared simulation route, not browser frame rate, a complete real career flow or the physical device.

Record exact SHA, toolchain/platform, fixture/seed, commands, units/tolerances, pass/fail and negative controls. Keep raw receipts and unsanitized shots private. For anything the player sees, attach independently reviewed, sanitized Mac-native screenshots at 390 portrait, 1440 and 1920 to the PR as AGENTS rule 3 requires; use the actual Project thread for Mac capture. Never retry until green or report skipped tests as passes. On reset, use an independently verified artifact, not a mutable donor workspace.

- [Locked rules checks](rules-toolchain.md): same mandatory rules lane from reviewed digests; missing or corrupt cache fails closed.
- [Asset preflight](../../experiments/asset-preflight/README.md) and [portable native shots](shots.md): decoded source, geometry, placement and exact artifact transfer. No automatic cleanup.
- [Local workerd oracle](../../experiments/workerd/README.md): opt-in exact-engine parity and crash-recovery check over synthetic local D1. Not a substitute for mandatory Miniflare acceptance or proof of managed D1 behavior.
- [Optional compiler/toolchain doctor](toolchains.md): verified native/WASM capability per host, not an installer or shipping dependency. Rust/WASM and Blood stay isolated evaluations until correctness, safety and net benefit are demonstrated. [Architecture rebuild](../design/waterline-architecture-rebuild.md) records research scope.

### Native and physical iPhone acceptance

For 3D changes run `pnpm lookdev:snap`, inspect the generated frames and use [shots](shots.md) for actual Mac GPU at 390 portrait, 1440 and 1920. A frozen fixture `/?lookdev=<preset>&t=<seconds>` fixes initial pose and weather; compare same backend, DPR and inputs. Record console/page errors, resource budget and matched movement. Cloud SwiftShader and an iOS Simulator run do not establish physical iPhone performance.

Physical iPhone Safari and installed PWA are milestone gates, not routine checks. Record exact build SHA, device/OS, mode, backend, DPR/render scale, startup to steering and direct Jobs, real voyage/miss/retry/catch/return and the accessible career path. Replay continuously for 5–10 minutes using comparable route/weather/inputs, record first/last-minute p50/p95 (existing p95 threshold ≤33.4 ms), missed/black frames, restart/resume and thermal degradation. Stable 60 FPS is the aspiration, not a device result inferred from Mac.

## Publish an approved candidate

Follow [AGENTS.md](../../AGENTS.md), [change control](change-control.md) and [studio roadmap](../studio/ROADMAP.md). The current owner-directed workflow publishes ready PRs only: keep incomplete or unreviewed work private; do not use a draft as a work queue. Complete exact-head checks, fresh independent review, and any applicable art decision before opening a ready PR. The underlying Agent PR workflow still supports drafts; do not change protected rules or lower checks to achieve ready-only delivery.

Where outside already authorized reversible work, obtain explicit approval for the exact verified head and any public/outward effect. Do not open an unauthorized PR, modify protected rules, enable/disable auto-merge, force-push, manually merge or deploy. A protected-path review cannot be substituted by agent review.

For an approved exact head, branch from `main`, recheck the verified SHA, and push only the task branch. Prepare `pr.md` following the existing template and concise evidence. In a REST-limited cloud session use the verified agent application:

```sh
REPO=yaaf-some/career-os
gh api -X POST repos/$REPO/actions/workflows/agent-pr.yml/dispatches -f ref=main \
  -f 'inputs[head]=branch-name' -f 'inputs[title]=[S12-XX] …' -F 'inputs[body]=@pr.md' \
  -f 'inputs[draft]=false'
gh api "repos/$REPO/pulls?state=open&head=${REPO%%/*}:branch-name" --jq '.[0] | {number, author: .user.login, head: .head.sha, draft, auto_merge}'
```

The expected author is the repository's Agent PR App. Check exact author/head/ready status and auto-merge. If no PR appears, inspect the Agent PR run and its jobs; don't fall back to a direct PR or blindly dispatch again. No stacked PRs: branch off the newly merged main for the next dependent change.

## Check CI, merge and release

```sh
sha=$(git rev-parse HEAD)
gh api repos/$REPO/commits/$sha/check-runs --jq '.check_runs[] | "\(.name): \(.status) \(.conclusion)"'
gh api repos/$REPO/pulls/$N --jq '{state: .mergeable_state, auto: (.auto_merge != null)}'
gh api "repos/$REPO/actions/runs?head_sha=$sha" --jq '.workflow_runs[] | "\(.id) \(.name) \(.conclusion)"'
gh api repos/$REPO/actions/runs/$RUN/jobs --jq '.jobs[] | "\(.id) \(.name): \(.conclusion)"'
gh api --allow-escape-sequences repos/$REPO/actions/jobs/$JOB/logs | sed 's/\x1b\[[0-9;]*m//g' | grep -nE 'Error|error|FAIL|denied' -A3 | head -60
```

Use the newest CI Gate for that exact head and confirm each required job. GitHub merges only when its rules are satisfied, including protected-path review and resolved threads. Never bypass a blocker. Release is a separate outcome: docs/tests-only merges skip production; runtime release checks reviewed provenance and the actual deployment/smoke result. Manual release approval belongs to the owner. Never paste unread logs containing private information.

## Credentials and environment

Keep development credentialless by default. Read-only live account inspection follows [Cloudflare runbook](cloudflare.md); production writes go through reviewed release or explicit owner-controlled operations. [Operator access](operator.md), if genuinely needed, uses its separately scoped connector/network-secret route, never printed credentials or a broadly scoped deploy token. See [bootstrap](bootstrap.md) and [secret rotation](secrets.md) for owner-managed operations. Worker model runs use the approved binding/gates, not personal API keys. Older vendor-specific environment setup and pilot outcomes are available in [Git history](https://github.com/yaaf-some/career-os/blob/998e017d71189471544c1325a9b63519d81736e6/docs/runbooks/cloud-sessions.md); they are not a claim about the current cloud or Mac.
