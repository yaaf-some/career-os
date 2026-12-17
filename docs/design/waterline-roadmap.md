# WaterLine roadmap · One playable voyage

[GitHub #547](https://github.com/yaaf-some/career-os/issues/547) tracks delivery. The [hybrid art guide](art-style.md) and [four reference boards](art-references/README.md) define the target. Start a session by reading the relevant issue and opening its panels. Use the same boat and towns from foggy departure through sunset and rain.

**Baseline** · [#564](https://github.com/yaaf-some/career-os/pull/564) established two-berth framing, a 52-unit bay, distance-based water bands and frame sampling. [Earlier phone frames](lookdev/549/) document progress. The illustrated towns, full atmosphere and physical-device results remain open.

## Work order

| Step | Work and issues | Evidence to bring back |
| --- | --- | --- |
| 1 · Establish the view | [#549](https://github.com/yaaf-some/career-os/issues/549) and [#561](https://github.com/yaaf-some/career-os/issues/561) measure departure, steering and startup. [#553](https://github.com/yaaf-some/career-os/issues/553) keeps jobs directly reachable. | Matched dusk shots and a moving turn. Record backend, time to steering and time to Jobs, including renderer failure. |
| 2 · Shape the voyage | [#558](https://github.com/yaaf-some/career-os/issues/558) builds C’s waterfall basin in A’s basalt. Blend B’s shallow shelves into A’s dark reach. [#552](https://github.com/yaaf-some/career-os/issues/552) tunes glide and wake. | Sail from both docks, turn, stop and return. Check rendered contact, chart, camera and bearing along overhangs and in fog. Distance stays on the surface and never limits job eligibility. |
| 3 · Build the landmarks | [#544](https://github.com/yaaf-some/career-os/issues/544) owns both towns and cliff detail. [#554](https://github.com/yaaf-some/career-os/issues/554) owns the C-proportioned trawler with A’s equipment. | Compare silhouettes offshore and close alongside. Show functioning landings, bell gallery, hillside stairs, work sheds, wheel and crane. Check hull contact after any model change. |
| 4 · Prove the atmosphere | [#549](https://github.com/yaaf-some/career-os/issues/549) coordinates lighting with #544 and #558. Compare C morning mist and waterfall spray, B sunset and A rain on the same route. | Show the beacon through fog, broken reflections, wake decay, chimney smoke and readable fishing cues. Compare performance with each effect enabled and disabled. |
| 5 · Play the whole minute | Reconcile [#538](https://github.com/yaaf-some/career-os/issues/538) and [PR #546](https://github.com/yaaf-some/career-os/pull/546) with [#555](https://github.com/yaaf-some/career-os/issues/555), [sound #454](https://github.com/yaaf-some/career-os/issues/454) and [tablet #455](https://github.com/yaaf-some/career-os/issues/455). | Owner review of one continuous departure, cast, wet note and return. Repeat muted and with Reduce Motion. Check direct job access and an empty day. Defer [rare sights #453](https://github.com/yaaf-some/career-os/issues/453) until the route reads well. |

## Graphics and engine decisions

Keep Three.js, TSL, WebGPU and WebGL2 fallback as the starting point. Compare original authored hero meshes against procedural versions with the same camera. Profile geometry, materials, shadows, atmospheric layers and water separately. Preserve readable silhouettes and lamps as quality scales down. Record download, decode, draw calls and frame cost against [ADR-050](../adr/ADR-050-waterline-v2-cove-and-assets.md). Evidence should precede any engine or budget proposal. This direction authorizes no spending or external asset uploads.

For each visual change, follow the [review checklist](art-style.md#review-visual-changes). Use the [device protocol](../../apps/web/src/app/world/CONTEXT.md) on iPhone 17, iPhone 16 Pro, iPad Pro M1 in both orientations, Pixel 10 and Mac M2. Include Safari and installed iOS mode. Report untested devices, cold start, ten-minute p50/p95, missed frames and resume latency. Target p95 ≤33.4 ms at 30 fps. Emulation covers framing only.

Record the base SHA, paired frames, actual backend, decision and open gaps on the owning issue. Keep #547 as the shared progress record.
