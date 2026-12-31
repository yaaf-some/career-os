# Waterline — Current operational status

**Verified baseline (30 December 2026):** the last successful production release is [#790](https://github.com/yaaf-some/career-os/pull/790), commit `998e017d71189471544c1325a9b63519d81736e6`. Its [Release run](https://github.com/yaaf-some/career-os/actions/runs/52413341432) completed the actual Deploy, migration, version check, promotion and Access smoke steps. Main at this checkpoint also includes the docs-only [#791](https://github.com/yaaf-some/career-os/pull/791), commit `a60bff39b7f32acc9be6eaa68c15c08240f41474`. This establishes release status, not acceptance of the game.

Next work and held candidates: [studio handoff](studio/HANDOFF.md), [current priorities](design/waterline-roadmap.md), [S12 roadmap](studio/ROADMAP.md).

## Shipped

- **Career workflow:** authenticated Worker, D1-backed job intake/deduplication, discovery, extraction, scoring, triage, tracker, source settings, Today/usage, and grounded job facts, cover notes, CV drafts and interview prep. Owner approval precedes document freeze; marking an application sent records the person's own action, not an automated submission. The API uses typed Hono RPC; ordinary jobs remain accessible without fishing.
- **Game and PWA:** React 19 PWA with one continuous Three.js cove, WebGPU/TSL and WebGL2 fallback, weather, sailing, real cast/miss/retry/catch, Logbook/Chart/Inventory, and shared provisional foreman's wharf. The old 2D world is retired. The Broken Coast layout and expanded motion experiments are not the default scene.
- **Durable haul:** up to four confirmed pending occurrences using the existing D1 settings/audit mechanism; no fabricated demo persistence. Exact-occurrence resolution, stale requests and source/fact revisions are guarded. #790 fixes delayed catch acknowledgements so an older response cannot overwrite a newer haul read or close an unrelated report. A Keep is confirmed against fresh authoritative state.
- **Verification and delivery:** credentialless builds, scoped CODEOWNERS, CI Gate and protected tests, exact source provenance, and isolated reviewed deployment tooling. Docs-only changes skip production. Actual local D1 tests and a completed stateful WebKit voyage are required by the relevant CI lanes; a skipped test or mere renderer success is not acceptance.

## Current direction (not shipped)

A single live-aboard fishing boat, exterior sailing and first-person aboard, replaces the proposed standalone home hub as the design target. Complete the existing world and the useful, physically grounded home loop first: comfortable movement, catch/review/keep/release, intake and real career work, with correct state, accessibility, responsive water/wake/smoke, coast and cohesive art. Current previews and source studies are provisional. New biomes and map expansion are paused.

Web-first Three.js with a renderer-independent Rust/WASM simulation kernel is the current research direction. Godot is deferred; other engines remain future options. Rust/WASM numerical shadow checks pass, but integrated performance and runtime adoption remain held. Future data-oriented location lifecycles and streaming will support expansion when resumed. Linked Blender and standalone workerd remain isolated experiments.

## Open gates

- Current live-aboard interaction, art, dry support, genuine route/clearance, resource lifetime and full-frame timing need integrated acceptance. Existing cliff/coast art and recurring water/wake remain under review.
- Mac/WebKit and desktop tests are evidence, not real iPhone or sustained PWA acceptance. Reserve physical phone gates for coherent milestones against an exact build.
- The independent release-controller design is not deployed. Current trust boundaries and owner-only decisions remain intact.
- Profile editor, outbound application submission/mail and calendar are not built. See the [architecture](architecture.md) and [trust contract](trust.md).

Historical releases and rationale live in merged PRs, ADRs and dated research rather than this current-status page.
