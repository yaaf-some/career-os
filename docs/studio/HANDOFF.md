# Handoff

Read [AGENTS.md](../../AGENTS.md), [current status](../status.md) and the [roadmap](ROADMAP.md). This is a concise continuity checkpoint, not extra approval. Verify the current main, release and branch/PR heads before relying on it.

## Current direction

Waterline is a cozy-horror coastal fishing game with a useful single-owner career system underneath. The approved concept books and Field Notes govern the art. Show, don't tell: familiar places shelter the player, curiosity and subtle dread draw them into discovery. Use original art before modeling; treat present assets and mechanics as provisional.

The chosen home base is **one live-aboard boat**, with an exterior sailing view and first-person aboard. The released foreman's wharf is a provisional foundation and may remain a sheltered mooring, not a second mandatory home. The earlier three-floor hut, static look-around and point-and-click presentation are not the direction. Fishing must be optional for career tasks. Real role findings, decisions, letters, CV and tracking remain usable and evidence-backed.

## Baseline and work lanes

| Lane | State / next |
|---|---|
| Source and production | Docs-only [#791](https://github.com/yaaf-some/career-os/pull/791) is the source baseline; production remains [#790](https://github.com/yaaf-some/career-os/pull/790), successful [actual Release/Deploy](https://github.com/yaaf-some/career-os/actions/runs/52413341432). Current default is the legacy cove, not an expanded or private live-aboard preview. |
| Career truth | Grounded typed API, guarded source/fact generations, durable haul occurrences, saved draft retention and direct Board/Inventory/Logbook. Keep actual D1 authority. |
| S12-01/06/07 | Approach intent, scene source leases/lifetime, fishing session and delayed catch acknowledgement safeguards have partial merged slices; [#790 evidence](../research/catch-ack-ordering/README.md). No whole-stage completion. |
| S12-02/04/05 | Linked-source Blender and asset preflight, optional standalone workerd parity; preserve existing required checks. Experiments are not default runtime dependencies or shipping art. |
| S12-10/11 | Next: comfortable, genuinely interactive aboard experience, physical receiving and job-review actions with precise membership and state; finish meaningful performance and visual gates. The private technical route is not shipped or art/handset-accepted. |
| Existing-world look | Improve recurring water patterns, direction-responsive wake/smoke, coastal shapes, textures and light. Hold visually weak or geometrically unsafe experiments. No new world/biome work now. |
| S10, S12-03/08/09 expansion | Approved future Broken Coast plan and inactive domain/layout work are retained. World/map expansion is paused until current priorities are complete; no new runtime flag, route or location activation. |
| Security and delivery | Preserve reviewed CI/Release boundaries and exact artifact provenance; independent release-controller remains an offline research direction. Do not print secrets or expose private preview data. |

## Verification and review

Use [cloud-first development](../runbooks/cloud-sessions.md): deterministic tests and real local D1 first, deliberate breakage, exact artifact/receipt identity; Mac only for real GPU, source/asset tools or Apple-specific checks. Use [portable native shots](../runbooks/shots.md) at 390 portrait, 1440 and 1920. Actual iPhone Safari/PWA is a milestone gate, not a recurring burden.

Compare matching inputs, camera, backend, resolution and source assets. Distinguish source-only, browser/native, physical-device, released and art-accepted evidence. A successful renderer or pretty picture is not completion; independent reviewers return known flaws before the owner sees them. Do not weaken acceptance or owner-only paths.

Prioritize web-first Rust/WASM simulation proof; native Godot is deferred. Numerical shadow parity has passed but integrated performance and active migration are held. Keep future location/streaming architecture separate from paused map expansion. See [architecture rebuild](../design/waterline-architecture-rebuild.md) for benchmark scope.

One writer per task. Keep the exact candidate private until its required checks and fresh review are complete; publish only through reviewed repo rules and [change control](../runbooks/change-control.md). The current owner direction for ready-only PR delivery is in [cloud workflow](../runbooks/cloud-sessions.md); protected instructions remain unchanged.

Only the owner decides art direction, external action, money or protected approval. Keep blockers local to a lane when possible and continue independent authorized work. Update this handoff in place, preserving meaningful new evidence without duplicating project history.
