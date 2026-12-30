# WaterLine specification

## Current product contract

WaterLine is a cozy-horror fishing game set in a living coastal cove, with a serious single-owner job-search system underneath. Dredge is the main inspiration, not a design or asset to reproduce. A recognizable grounded maritime world offers shelter and curiosity; strange discoveries and growing subtle dread are revealed through play rather than explanatory captions.

The owner-approved concept books and Field Notes govern visual decisions. The [public art guide](art-style.md) is supporting reference; [current priorities](waterline-roadmap.md) and [S12 roadmap](../studio/ROADMAP.md) govern work order. The shipped game is the [current status](../status.md), not the design target or any technical preview.

### Voyage and home

- **One live-aboard fishing boat.** Exterior sailing and comfortable first-person aboard are the selected direction. A dry, spacious working boat is both transportation and refuge. The existing wharf is a provisional foundation and possible optional sheltered mooring, not a second required home; earlier tall-hut or static room navigation is superseded.
- Explore, steer and turn with believable momentum, find a physical fishing spot, cast, miss/retry, catch, inspect, keep or release. The sea, weather, chimney smoke, wake, cliffs and shore should react coherently and not reveal repetitive textures or obvious procedural seams. Use apparent conditions and in-world objects instead of stickers or explanatory overlays. Don't turn the home into a point-and-click menu.
- The refuge should make useful work calm and tangible. Optional catch storage (four exact real occurrences), supported inspection, clear source-grounded reports, an accessible job board, draft work and visible closure; no compulsory fishing, voyage, sorting, waiting or artificial reward grind before job access.
- Bellwatch's compact village stands entirely above tidal water on pilings and bridges. Millhaven is a larger working waterfront with docks and activity. The old modeled locations are provisional. Concept first, source assets second; preserve navigable physical routes, actual support and believable scale. Expanding the map/new biomes is future work, paused while the existing-world and aboard loop are completed.

### Career contract

- The Worker, current source evidence and durable state are authoritative. A role may show fit, a supported strength, an explicit gap and a writing angle only where the posting and approved facts support them. Missing or stale evidence remains honest; a score alone cannot establish a strong match.
- Catching an item alone never changes an application. Confirmed Keep/Let go resolves the exact occurrence; Put back leaves it unchanged. A clean document editor, review, copy/export and manual application steps remain available. Never auto-submit, auto-send, invent facts or mark sent before the owner's actual action.
- Keep direct job access (Menu, then Inventory) in both working and failed-3D states without compulsory fishing. Cancel or resolve an active cast before opening it; preserve modal and inert-state guards. Keyboard, touch, screen reader and Reduce Motion must remain usable. Fixture/demo data is fictional and cannot write real career records.

### Acceptance

- iPhone Safari portrait is primary, both with browser bars and installed PWA; inspect desktop 1440 and 1920 as well. Aim for stable 60 FPS where sustainable; use the reproducible device procedure in [cloud sessions](../runbooks/cloud-sessions.md). Mac/simulator/cloud success is not physical handset acceptance.
- Prove a complete real voyage and aboard interaction against exact source and synthetic local D1, including miss/retry, same occurrence, no-write Put back and durable deliberate outcomes. No teleport, simulated success, alternate state owner or hidden geometry. Matched visual captures and deliberate failing controls are required.
- Art fidelity, accessible actions, performance and state integrity are independent gates. Do not adopt an engine, language, model or scene variant on an isolated timing, art study or passed screenshot alone.

The retired nine-place 2D prototype is preserved in [repository history](https://github.com/yaaf-some/career-os/blob/998e017d71189471544c1325a9b63519d81736e6/docs/design/waterline-spec.md); it is not a current requirement.
